import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    type Role,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

// `bindComments` in a package whose rules let each member write each comment. So each refusal here is of core.

const SCHEMA = `
import { collection, date, defineSchema, inList, relation, text, user } from '@ferrobase/client/schema'
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
export default defineSchema({
    folders: collection({ fields: { title: text() } }),
    notes: collection({
        fields: { title: text(), folder: relation('folders', { onDelete: 'cascade' }) },
        indexes: [{ fields: ['folder'] }],
        rules: { read: notGuest, create: notGuest, update: notGuest, delete: notGuest },
    }),
    remarks: collection({
        fields: {
            note: relation('notes', { required: true, onDelete: 'cascade' }),
            parent_id: relation('remarks', { onDelete: 'cascade' }),
            body: text({ required: true }),
            resolved_at: date(),
            author: relation('users', { onDelete: 'setNull' }),
            author_name: text(),
            created_at: date({ required: true }),
        },
        indexes: [{ fields: ['note', 'id'] }, { fields: ['parent_id'] }],
    }),
    comments: collection({
        fields: {
            note: relation('notes', { required: true, onDelete: 'cascade' }),
            place: text(),
            parent_id: relation('comments', { onDelete: 'cascade' }),
            body: text({ required: true }),
            resolved_at: date(),
            author: relation('users', { onDelete: 'setNull' }),
            author_name: text(),
            created_at: date({ required: true }),
            edited_at: date(),
        },
        indexes: [{ fields: ['note', 'id'] }, { fields: ['parent_id'] }],
        rules: { read: notGuest, create: notGuest, update: notGuest, delete: notGuest },
    }),
})
`

/** The most comments of a note in this test. */
const MOST = 6

const SERVER = `
import { cron, hooks, jobs, kv, log, newId, push, reject, routes } from 'ferrobase:server'
import { bindComments } from '@tinycld/core/server/comments'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

provideNotificationKinds('widgets', [{
    package: 'widgets',
    type: 'comment_mention',
    access: 'record',
    isMutable: true,
    canRead: async (reader, { id }, db) => (await db.get('widgets/notes', id)) !== null,
}])
const notifications = bindNotifications({ jobs, log, newId, push }, 'widgets')
bindComments({ cron, hooks, kv, reject, notifications }, {
    collection: 'widgets/comments',
    target: { collection: 'widgets/notes', field: 'note' },
    type: 'comment_mention',
    pathOf: ({ id, note, parent_id }) => '/a/widgets/' + note + '?thread=' + (parent_id ?? id),
}, ${MOST})
// A field that only this package has, as \`CONVERSION.md\` describes it: after \`bindComments\`
hooks.before('widgets/comments', 'create', ({ record }) => {
    record.edited_at = null
})
hooks.before('widgets/comments', 'update', ({ record, old }) => {
    if (record.body !== old.body) record.edited_at = Date.now()
})
// With the limit of production
bindComments({ cron, hooks, kv, reject, notifications }, {
    collection: 'widgets/remarks',
    target: { collection: 'widgets/notes', field: 'note' },
    type: 'comment_mention',
    pathOf: ({ note }) => '/a/widgets/' + note,
    maxCharacters: 10000,
})

const admin = { public: true }
routes.post('/remarks', async (request, { admin: { db } }) => {
    const { note, author, body, count } = await request.json()
    const row = { note, author, parent_id: null, resolved_at: null, author_name: null, created_at: 1 }
    const ops = Array.from({ length: count }, () => ({
        create: 'widgets/remarks',
        record: { ...row, body: body.padEnd(10000, '字') },
    }))
    await db.batch(ops)
    return Response.json({})
}, admin)
routes.post('/create', async (request, { admin: { db } }) => {
    const { address, record } = await request.json()
    return Response.json(await db.create(address, record))
}, admin)
routes.post('/update', async (request, { admin: { db } }) => {
    const { address, id, set } = await request.json()
    return Response.json(await db.update(address, id, set))
}, admin)
routes.post('/delete', async (request, { admin: { db } }) => {
    const { address, id } = await request.json()
    await db.delete(address, id)
    return Response.json({})
}, admin)
routes.post('/mentions', async (request, { admin: { db } }) =>
    Response.json(await db.find('core/comment_mentions', { where: await request.json() })), admin)
routes.post('/enqueue', async request => {
    const { name, payload } = await request.json()
    return Response.json(await jobs.enqueue(name, payload))
}, admin)
`

const COMMENTS = 'widgets/comments'
const NOTES = 'widgets/notes'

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

async function rename({ id }: { id: string }, name: string) {
    const answer = await by.owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    for (const role of ['owner', 'admin', 'member'] as const) by[role] = await clients.signIn(role)
    await rename(by.member, 'Mia Member')
    await rename(by.admin, 'Ada Admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const makeNote = async (): Promise<string> =>
    (await post('create', { address: NOTES, record: { title: 'Plan' } })).id

beforeEach(async () => {
    note = await makeNote()
})

const token = ({ id }: { id: string }) => `[[@${id}]]`

const comment = (author: SignedInClient, more: Row = {}) => ({
    id: newId(),
    note,
    place: 'title',
    parent_id: null,
    body: 'Hello',
    resolved_at: null,
    author: author.id,
    author_name: null,
    created_at: Date.now(),
    ...more,
})

async function write(author: SignedInClient, more: Row = {}): Promise<string> {
    const { id } = await insert(author, COMMENTS, comment(author, more))
    await settleJobs(server)
    return id
}

const stored = async (id: string) =>
    (await rows(by.owner, COMMENTS)).find(row => row.id === id) ?? null

async function noticesOf(client: SignedInClient) {
    const all = await rows(client, 'core/notifications')
    return all.filter(row => row.record_id === note)
}

const refusal = (reason: string, field?: string) => ({
    code: 'rejected',
    reason,
    ...(field && { field }),
})

describe('a new comment', () => {
    test('has the author and the name of the server', async () => {
        const id = await write(by.member, {
            author: by.owner.id,
            author_name: 'The Owner',
            body: token(by.admin),
        })
        expect(await stored(id)).toMatchObject({ author: by.member.id, author_name: 'Mia Member' })
        const [notice] = await noticesOf(by.admin)
        expect(notice).toMatchObject({
            title: 'Mia Member mentioned you',
            path: `/a/widgets/${note}?thread=${id}`,
        })
    })

    test('has the time of the server', async () => {
        const start = Date.now()
        const id = await write(by.member, { created_at: 1, edited_at: 5 })
        const row = await stored(id)
        expect(row?.created_at).toBeGreaterThanOrEqual(start)
        expect(row?.edited_at).toBeNull()
    })

    test('of a visitor keeps the name that the server code gives, with no marks of direction', async () => {
        const { id } = await post('create', {
            address: COMMENTS,
            record: comment(by.member, { author: null, author_name: ' Vic\u202e  Visitor ' }),
        })
        expect(await stored(id)).toMatchObject({ author: null, author_name: 'Vic Visitor' })
    })

    test('needs a text, and has the limit of its package', async () => {
        for (const [body, message] of [
            [' ', 'Write a comment first.'],
            ['a'.repeat(4001), 'A comment has at most 4,000 characters.'],
        ]) {
            await expect(write(by.member, { body })).rejects.toMatchObject({
                ...refusal('bad_comment', 'body'),
                message,
            })
        }
        const long = { note, author: by.member.id, count: 1 }
        await post('remarks', { ...long, body: 'a'.repeat(10_000) })
        await expect(post('remarks', { ...long, body: 'a'.repeat(10_001) })).rejects.toThrow()
    })

    test('replies only to the first comment of a thread of the same record', async () => {
        const root = await write(by.member)
        const reply = await write(by.admin, { parent_id: root, body: token(by.member) })
        const [notice] = await noticesOf(by.member)
        expect(notice.path).toBe(`/a/widgets/${note}?thread=${root}`)
        await expect(write(by.member, { parent_id: reply })).rejects.toMatchObject(
            refusal('bad_thread', 'parent_id')
        )
        const other = await makeNote()
        await expect(write(by.member, { parent_id: root, note: other })).rejects.toMatchObject(
            refusal('bad_thread', 'parent_id')
        )
        await remove(by.member, COMMENTS, root)
        await expect(write(by.member, { parent_id: root })).rejects.toMatchObject(
            refusal('thread_gone', 'parent_id')
        )
    })

    test('is refused when the record has the most comments', async () => {
        const ids: string[] = []
        while (ids.length < MOST) ids.push(await write(by.member))
        await expect(write(by.member)).rejects.toMatchObject(refusal('too_many_comments'))
        // Another record has its own count, and a delete makes room
        await write(by.member, { note: await makeNote() })
        await remove(by.member, COMMENTS, ids[0])
        await write(by.member)
    })
})

describe('many texts of one user in a short time', () => {
    const MOST_TEXTS = 50
    const AT_ONCE = refusal('too_many_at_once')

    /** One request, with new comments of one note after the other: a note has room for `MOST`. */
    async function sendTogether(author: SignedInClient, count: number, body = 'Hello') {
        const comments: Row[] = []
        for (let index = 0; index < count; index++) {
            if (index % MOST === 0) note = await makeNote()
            comments.push(comment(author, { body }))
        }
        await author.connection.write(
            comments.map(row => ({ op: 'insert', collection: COMMENTS, row }))
        )
        return comments
    }

    test('are refused above 50, also in one request, and none of that request is saved', async () => {
        const writer = await clients.signIn('member')
        await expect(sendTogether(writer, MOST_TEXTS + 1)).rejects.toMatchObject({
            ...AT_ONCE,
            message: 'Too many comments in a short time. Wait some seconds, then try again.',
        })
        const mine = async () =>
            (await rows(writer, COMMENTS)).filter(({ author }) => author === writer.id)
        expect(await mine()).toEqual([])

        await sendTogether(writer, MOST_TEXTS)
        expect(await mine()).toHaveLength(MOST_TEXTS)
        note = await makeNote()
        await expect(insert(writer, COMMENTS, comment(writer))).rejects.toMatchObject(AT_ONCE)
        // Another user has a count of their own
        await insert(by.member, COMMENTS, comment(by.member))
        await server.clock.advance(10_000)
        await insert(writer, COMMENTS, comment(writer))
    })

    test('count edits of the text too, and not the other changes', async () => {
        const writer = await clients.signIn('member')
        const [{ id }] = await sendTogether(writer, MOST_TEXTS)
        await expect(update(writer, COMMENTS, String(id), { body: 'New' })).rejects.toMatchObject(
            AT_ONCE
        )
        await update(writer, COMMENTS, String(id), { resolved_at: 7 })
        await server.clock.advance(10_000)
        await update(writer, COMMENTS, String(id), { body: 'New' })
    })

    test('are not counted for server code', async () => {
        await post('remarks', { note, author: by.member.id, body: 'Hi', count: MOST_TEXTS + 10 })
        await insert(by.member, COMMENTS, comment(by.member))
    })
})

describe('a change', () => {
    test('of the author or the name is refused, also with a new text and also to oneself', async () => {
        const id = await write(by.owner)
        const changes: Row[] = [
            { author: by.member.id },
            { author: by.member.id, body: `Pay me ${token(by.admin)}` },
            { author_name: 'Somebody' },
        ]
        for (const change of changes) {
            await expect(update(by.member, COMMENTS, id, change)).rejects.toMatchObject(
                refusal('not_changeable')
            )
        }
        await expect(
            update(by.owner, COMMENTS, id, { author_name: 'Somebody' })
        ).rejects.toMatchObject(refusal('not_changeable', 'author_name'))
        await settleJobs(server)
        expect(await stored(id)).toMatchObject({ author: by.owner.id, body: 'Hello' })
        expect(await noticesOf(by.admin)).toEqual([])
    })

    test('of the place, the thread or the time is refused', async () => {
        const id = await write(by.member)
        const root = await write(by.member)
        for (const [field, value] of [
            ['note', await makeNote()],
            ['place', 'end'],
            ['parent_id', root],
            ['created_at', 1],
        ]) {
            const change = { [String(field)]: value }
            await expect(update(by.member, COMMENTS, id, change)).rejects.toMatchObject(
                refusal('not_changeable', String(field))
            )
        }
    })

    test('of the text is only for the author, and each person can resolve', async () => {
        const id = await write(by.member)
        await expect(update(by.admin, COMMENTS, id, { body: 'Mine' })).rejects.toMatchObject(
            refusal('not_yours', 'body')
        )
        await update(by.admin, COMMENTS, id, { resolved_at: 7 })
        await update(by.member, COMMENTS, id, { body: `Look ${token(by.admin)}` })
        await settleJobs(server)
        expect(await stored(id)).toMatchObject({ resolved_at: 7, author_name: 'Mia Member' })
        expect(await noticesOf(by.admin)).toHaveLength(1)
        await expect(update(by.member, COMMENTS, id, { body: '' })).rejects.toMatchObject(
            refusal('bad_comment', 'body')
        )
    })

    test('of a field that only the package has comes from its own hook', async () => {
        const id = await write(by.member)
        await expect(
            update(by.member, COMMENTS, id, { body: 'New', edited_at: 5 })
        ).rejects.toMatchObject(refusal('not_changeable', 'edited_at'))
        await update(by.admin, COMMENTS, id, { resolved_at: 7 })
        expect(await stored(id)).toMatchObject({ edited_at: null })
        const start = Date.now()
        await update(by.member, COMMENTS, id, { body: 'New' })
        expect((await stored(id))?.edited_at).toBeGreaterThanOrEqual(start)
    })

    test('by server code can move a comment', async () => {
        const id = await write(by.member)
        await post('update', { address: COMMENTS, id, set: { place: 'end' } })
        expect(await stored(id)).toMatchObject({ place: 'end' })
    })
})

describe('a deleted comment', () => {
    const mentionsOf = (id: string): Promise<Row[]> => post('mentions', { comment_id: { _eq: id } })

    test('takes its notifications and mentions away, and no others', async () => {
        const id = await write(by.member, { body: `${token(by.admin)} ${token(by.owner)}` })
        const kept = await write(by.member, { body: token(by.admin) })
        await remove(by.member, COMMENTS, id)
        await settleJobs(server)
        expect(await mentionsOf(id)).toEqual([])
        expect(await noticesOf(by.owner)).toEqual([])
        const left = await noticesOf(by.admin)
        expect(left.map(({ details }) => details)).toEqual([
            { commentCollection: COMMENTS, commentId: kept },
        ])
    })

    test('takes those of its replies too', async () => {
        const root = await write(by.member)
        const reply = await write(by.member, { parent_id: root, body: token(by.admin) })
        expect(await noticesOf(by.admin)).toHaveLength(1)
        await remove(by.member, COMMENTS, root)
        await settleJobs(server)
        expect(await mentionsOf(reply)).toEqual([])
        expect(await noticesOf(by.admin)).toEqual([])
    })

    test('with its record does the same', async () => {
        const id = await write(by.member, { body: token(by.admin) })
        await post('delete', { address: NOTES, id: note })
        await settleJobs(server)
        expect(await mentionsOf(id)).toEqual([])
        expect(await noticesOf(by.admin)).toEqual([])
    })

    // A `beforeCommit` hook of the comments, also one that does nothing, has no memory for these 150 MB of text
    test('of a record with the most and the longest comments can go with it', async () => {
        // 5,000 in all. On Linux, 100 of them in one call do not fit in its memory
        const remarks = { note, author: by.member.id, body: 'Long ', count: 50 }
        for (let made = 0; made < 4950; made += remarks.count) await post('remarks', remarks)
        await post('remarks', { ...remarks, count: 49 })
        await post('remarks', { ...remarks, body: token(by.admin), count: 1 })
        await expect.poll(() => noticesOf(by.admin), { timeout: 10_000 }).toHaveLength(1)
        await remove(by.member, NOTES, note)
        await settleJobs(server)
        expect(await noticesOf(by.admin)).toEqual([])
    }, 120_000)

    // No `before` hook runs for the note
    test('of a record that goes with its folder is found the next day', async () => {
        const kept = await write(by.member, { body: token(by.owner) })
        const { id: folder } = await post('create', {
            address: 'widgets/folders',
            record: { title: 'Old' },
        })
        const { id: inFolder } = await post('create', {
            address: NOTES,
            record: { title: 'Plan', folder },
        })
        const id = await write(by.member, { note: inFolder, body: token(by.admin) })
        const notices = async () =>
            (await rows(by.admin, 'core/notifications')).filter(row => row.record_id === inFolder)
        await post('delete', { address: 'widgets/folders', id: folder })
        await settleJobs(server)
        expect(await notices()).toHaveLength(1)

        await server.clock.advance(24 * 60 * 60 * 1000)
        await settleJobs(server)
        expect(await notices()).toEqual([])
        expect(await mentionsOf(id)).toEqual([])
        expect(await mentionsOf(kept)).toHaveLength(1)
        expect(await noticesOf(by.owner)).toHaveLength(1)
    })

    test('gets no notification from a delivery that comes later', async () => {
        const deliver = (id: string) =>
            post('enqueue', {
                name: 'widgets.notify.deliver',
                payload: {
                    key: `mention:${COMMENTS}:${id}`,
                    package: 'widgets',
                    request: {
                        type: 'comment_mention',
                        title: 'Late',
                        path: '/a/widgets',
                        record: { collection: NOTES, id: note },
                    },
                    comment: { collection: COMMENTS, id },
                    userIds: [by.admin.id],
                },
            })
        const id = await write(by.member, { body: token(by.admin) })
        // The person deleted the row: the same delivery writes it again, because the mention is there
        const [first] = await noticesOf(by.admin)
        await remove(by.admin, 'core/notifications', String(first.id))
        await deliver(id)
        await settleJobs(server)
        expect(await noticesOf(by.admin)).toHaveLength(1)

        await remove(by.member, COMMENTS, id)
        await settleJobs(server)
        await deliver(id)
        await settleJobs(server)
        expect(await noticesOf(by.admin)).toEqual([])
    })
})
