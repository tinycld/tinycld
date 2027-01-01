import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    type Role,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { offName, SWITCHES_APP } from '@tinycld/core/shared/internal/lib/notify/switches'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

// `notifyMentions` in the hooks of a package with comments. A client writes only the comment.

const SCHEMA = `
import { collection, defineSchema, eq, inList, relation, text, user } from '@ferrobase/client/schema'
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
export default defineSchema({
    notes: collection({ fields: { hidden_from: relation('users') } }),
    comments: collection({
        fields: {
            note: relation('notes', { required: true, onDelete: 'cascade' }),
            body: text({ required: true }),
            author: relation('users', { onDelete: 'setNull' }),
            author_name: text(),
        },
        rules: { read: notGuest, create: row => eq(row.author, user.id), update: row => eq(row.author, user.id) },
    }),
})
`

const SERVER = `
import { hooks, jobs, log, newId, push, routes } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

provideNotificationKinds('widgets', [{
    package: 'widgets',
    type: 'comment_mention',
    access: 'record',
    isMutable: true,
    canRead: async (reader, { id }, db) => {
        const note = await db.get('widgets/notes', id)
        return note !== null && note.hidden_from !== reader.id
    },
}])
const { notifyMentions } = bindNotifications({ jobs, log, newId, push }, 'widgets')

const notify = ({ record, db }) => notifyMentions(db, {
    type: 'comment_mention',
    comment: {
        collection: 'widgets/comments',
        id: record.id,
        body: record.body,
        author: record.author,
        authorName: record.author_name,
    },
    target: { collection: 'widgets/notes', id: record.note },
    path: '/a/widgets?note=' + record.note + '&thread=' + record.id,
})
hooks.before('widgets/comments', 'create', notify)
hooks.before('widgets/comments', 'update', notify)

routes.post('/create', async (request, { admin: { db } }) => {
    const { address, record } = await request.json()
    return Response.json(await db.create(address, record))
}, { public: true })
// A text that several persons write together, and that the server saves
routes.post('/shared-text', async (request, { admin: { db } }) => {
    const { note, body, oldBody, isOfServer } = await request.json()
    const record = { collection: 'widgets/notes', id: note }
    await db.transaction(tx => notifyMentions(tx, {
        type: 'comment_mention',
        comment: { ...record, body, author: null, authorName: null },
        target: record,
        path: '/a/widgets?note=' + note,
        oldBody,
        isOfServer,
    }))
    return Response.json({})
}, { public: true })
routes.post('/mentions', async (request, { admin: { db } }) =>
    Response.json(await db.find('core/comment_mentions', { where: await request.json() })), { public: true })
`

const COMMENTS = 'widgets/comments'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let note: string
const by = {} as Record<Role, SignedInClient>

async function post(path: string, body: unknown) {
    const answer = await server.fetch(`/api/widgets/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    expect(answer.ok, await answer.clone().text()).toBe(true)
    return answer.json()
}

/** What a manager does with an account. */
async function manage({ id }: { id: string }, method: 'PATCH' | 'DELETE', change?: object) {
    const answer = await by.owner.fetch(`/api/auth/admin/users/${id}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change ?? {}),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

async function newMember(name: string) {
    const client = await clients.signIn('member')
    await manage(client, 'PATCH', { name })
    return client
}

/** Beside the app, so `app.remove()` removes it too. */
const logs = () => join(dirname(app.dir), 'logs')

const makeNote = async (hiddenFrom: string | null = null): Promise<string> =>
    (await post('create', { address: 'widgets/notes', record: { hidden_from: hiddenFrom } })).id

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    mkdirSync(logs())
    server = await startWithJobs(() =>
        startWithLog(logs(), binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
    for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
        by[role] = await clients.signIn(role)
    }
    await manage(by.member, 'PATCH', { name: 'Mia Member' })
    await manage(by.admin, 'PATCH', { name: 'Ada Admin' })
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

beforeEach(async () => {
    note = await makeNote()
})

const token = ({ id }: { id: string }, name?: string) => `[[@${id}${name ? `|${name}` : ''}]]`

async function comment(author: SignedInClient, body: string, more: Row = {}): Promise<string> {
    const row = { id: newId(), note, body, author: author.id, author_name: 'Copy', ...more }
    await insert(author, COMMENTS, row)
    await settleJobs(server)
    return row.id
}

async function edit(author: SignedInClient, id: string, body: string) {
    await update(author, COMMENTS, id, { body })
    await settleJobs(server)
}

/** The people whom the server stored for the comment. */
async function mentionedIn(id: string): Promise<string[]> {
    const found: Row[] = await post('mentions', { comment_id: { _eq: id } })
    return found.map(row => String(row.mentioned_user)).sort()
}

/** The notifications of a user about the note of the test. */
async function noticesOf(client: SignedInClient) {
    const all = await rows(client, 'core/notifications')
    return all.filter(row => row.record_id === note)
}

const idsOf = (...people: { id: string }[]) => people.map(({ id }) => id).sort()

describe('a new comment', () => {
    test('notifies each person one time, and stores the mention', async () => {
        const body = `Hi ${token(by.admin)} and ${token(by.owner)}, ${token(by.admin, 'Ada')}`
        const id = await comment(by.member, body)
        expect(await mentionedIn(id)).toEqual(idsOf(by.admin, by.owner))
        expect(await post('mentions', { comment_id: { _eq: id } })).toContainEqual(
            expect.objectContaining({
                comment_collection: COMMENTS,
                target_collection: 'widgets/notes',
                target_id: note,
                mentioned_user: by.admin.id,
                created_at: expect.any(Number),
            })
        )
        expect(await noticesOf(by.admin)).toEqual([
            expect.objectContaining({
                package: 'widgets',
                type: 'comment_mention',
                title: 'Mia Member mentioned you',
                path: `/a/widgets?note=${note}&thread=${id}`,
                record_collection: 'widgets/notes',
                details: { commentCollection: COMMENTS, commentId: id },
            }),
        ])
        expect(await noticesOf(by.owner)).toHaveLength(1)
    })

    test('gives nothing to the author', async () => {
        const id = await comment(by.member, `Note to me ${token(by.member)}`)
        expect(await mentionedIn(id)).toEqual([])
        expect(await noticesOf(by.member)).toEqual([])
    })

    test('gives nothing to a person who cannot read the target', async () => {
        note = await makeNote(by.admin.id)
        const id = await comment(by.member, `${token(by.admin)} ${token(by.owner)}`)
        expect(await mentionedIn(id)).toEqual(idsOf(by.owner))
        expect(await noticesOf(by.admin)).toEqual([])
    })

    test('gives nothing to a person with the level none for the package', async () => {
        const refused = await newMember('Nia None')
        const row = { id: newId(), user: refused.id, pkg: 'widgets', access: 'none' }
        await insert(by.owner, 'core/org_pkg_access', row)
        const id = await comment(by.member, `Hi ${token(refused)} ${token(by.owner)}`)
        expect(await mentionedIn(id)).toEqual(idsOf(by.owner))
        expect(await noticesOf(refused)).toEqual([])
    })

    test('ignores an id that is no user, also a very long one', async () => {
        const body = `${token({ id: newId() })} [[@nobody]] [[@${'a'.repeat(300)}]] ${token(by.admin)}`
        expect(await mentionedIn(await comment(by.member, body))).toEqual(idsOf(by.admin))
    })

    test('a person who switched mentions off is stored, and gets no notification', async () => {
        const quiet = await newMember('Quin Quiet')
        await insert(quiet, 'core/user_preferences', {
            id: newId(),
            user: quiet.id,
            app: SWITCHES_APP,
            name: offName('comment_mention'),
            value: true,
        })
        const id = await comment(by.member, token(quiet))
        expect(await mentionedIn(id)).toEqual([quiet.id])
        expect(await noticesOf(quiet)).toEqual([])
    })

    test('a comment of a visitor or of a guest mentions nobody', async () => {
        const record = { id: newId(), note, body: token(by.admin), author_name: 'Vic Visitor' }
        await post('create', { address: COMMENTS, record })
        await settleJobs(server)
        expect(await mentionedIn(record.id)).toEqual([])
        expect(await mentionedIn(await comment(by.guest, token(by.admin)))).toEqual([])
        expect(await noticesOf(by.admin)).toEqual([])
    })

    test('names at most 40 people', async () => {
        const crowd = (count: number) =>
            Array.from({ length: count }, () => token({ id: newId() })).join(' ')
        const id = await comment(by.member, `${crowd(39)} ${token(by.admin)}`)
        expect(await mentionedIn(id)).toEqual([by.admin.id])
        // A package asks `commentProblem` first, which gives the user the reason
        const body = `Too many ${crowd(41)}`
        await expect(comment(by.member, body)).rejects.toThrow()
        const stored = await rows(by.member, COMMENTS)
        expect(stored.map(row => row.body)).not.toContain(body)
    })
})

describe('a text of the server with no author', () => {
    const save = async (body: string, isOfServer = true) => {
        await post('shared-text', { note, body, isOfServer })
        await settleJobs(server)
    }

    test('notifies each person one time, with no name in the title', async () => {
        await save(`Ask ${token(by.admin)}`)
        await save(`Ask ${token(by.admin)} or ${token(by.owner)}`)
        for (const person of [by.admin, by.owner]) {
            expect(await noticesOf(person)).toEqual([
                expect.objectContaining({ title: 'You were mentioned' }),
            ])
        }
    })

    test('mentions nobody when the package does not say that it is of the server', async () => {
        await save(token(by.admin), false)
        expect(await noticesOf(by.admin)).toEqual([])
    })

    test('with more than 40 people is saved, and mentions the first ones', async () => {
        const others = Array.from({ length: 40 }, () => token({ id: newId() })).join(' ')
        await save(`${token(by.admin)} ${others} ${token(by.owner)}`)
        expect(await noticesOf(by.admin)).toHaveLength(1)
        expect(await noticesOf(by.owner)).toEqual([])
        const [line, ...more] = linesOf(logs(), 'only the first ones are notified')
        expect(more).toEqual([])
        expect(line).toContain(note)
        expect(line).toMatch(/count\D+42/)
        expect(line).not.toContain(by.admin.id)
    })

    test('writes the warning only for a save that adds a person who gets nothing', async () => {
        const crowd = Array.from({ length: 41 }, () => token({ id: newId() })).join(' ')
        const saveAfter = async (oldBody: string | null, body: string) => {
            await post('shared-text', { note, body, oldBody, isOfServer: true })
            await settleJobs(server)
            return linesOf(logs(), 'only the first ones are notified', note).length
        }
        expect(await saveAfter(null, crowd)).toBe(1)
        expect(await saveAfter(crowd, `${crowd} and more text`)).toBe(1)
        // The new person takes a place of the first 40, and the one who loses it was there before
        expect(await saveAfter(crowd, `${token(by.admin)} ${crowd}`)).toBe(1)
        expect(await noticesOf(by.admin)).toHaveLength(1)
        expect(await saveAfter(crowd, `${crowd} ${token(by.owner)}`)).toBe(2)
    })
})

describe('the text of the notification', () => {
    let olga: SignedInClient
    beforeAll(async () => {
        olga = await newMember('Olga Owner')
    })

    const bodyOf = async (body: string) => {
        await comment(by.member, `${body}${token(olga, 'Old Name')}`)
        const [notice] = await noticesOf(olga)
        return String(notice.body)
    }

    test('has the names of now in place of the tokens', async () => {
        expect(await bodyOf(`Ask ${token(by.admin, 'Eve')} or `)).toBe(
            'Ask @Ada Admin or @Olga Owner'
        )
    })

    test('shows an id that is no user as plain text, with no @', async () => {
        const unknown = `${token({ id: 'x' }, 'Bo')}, ${token({ id: newId() })}`
        expect(await bodyOf(`Ask ${unknown} or `)).toBe('Ask Bo, someone or @Olga Owner')
    })

    test('has at most 200 characters, and no part of a name at the end', async () => {
        expect(await bodyOf('a'.repeat(300))).toBe(`${'a'.repeat(199)}…`)
        note = await makeNote()
        expect(await bodyOf('b'.repeat(195))).toBe(`${'b'.repeat(195)}…`)
    })
})

describe('an edit', () => {
    test('notifies only the person whom it adds', async () => {
        const id = await comment(by.member, `Hi ${token(by.admin)}`)
        await edit(by.member, id, `Hello ${token(by.admin)} and ${token(by.owner)}`)
        await edit(by.member, id, `Hello again ${token(by.admin)} and ${token(by.owner)}`)
        expect(await mentionedIn(id)).toEqual(idsOf(by.admin, by.owner))
        expect(await noticesOf(by.admin)).toHaveLength(1)
        expect(await noticesOf(by.owner)).toHaveLength(1)
    })

    test('that takes a mention out and puts it in again notifies nobody again', async () => {
        const id = await comment(by.member, token(by.admin))
        await edit(by.member, id, 'Nobody')
        await edit(by.member, id, token(by.admin))
        expect(await noticesOf(by.admin)).toHaveLength(1)
    })
})

describe('a deleted person', () => {
    test('keeps the mention from before, also after an edit, and gets no new one', async () => {
        const leaver = await newMember('Lee Leaver')
        const id = await comment(by.member, `Hi ${token(leaver)}`)
        await manage(leaver, 'DELETE')
        await edit(by.member, id, `Hi ${token(leaver)} and ${token(by.owner)}`)
        expect(await mentionedIn(id)).toEqual(idsOf(leaver, by.owner))
        const [notice] = await noticesOf(by.owner)
        expect(notice.body).toMatch(/^Hi @Lee Leaver and @/)
        expect(await mentionedIn(await comment(by.member, token(leaver)))).toEqual([])
    })

    test('stays the author of a comment, with the name', async () => {
        const leaver = await newMember('Lou Leaver')
        const id = await comment(leaver, 'Hello')
        await manage(leaver, 'DELETE')
        const found = await rows(by.member, COMMENTS)
        expect(found.find(row => row.id === id)?.author).toBe(leaver.id)
        const people = await rows(by.member, 'users')
        expect(people.find(row => row.id === leaver.id)?.name).toBe('Lou Leaver')
    })
})
