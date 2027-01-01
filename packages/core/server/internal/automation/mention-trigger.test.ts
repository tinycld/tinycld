// The trigger "I'm mentioned in a comment" of core, with the comments of a package. `widgets` has no name in core.

import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { DISPATCH_JOB } from '@tinycld/core/server/internal/automation/on-changes'
import {
    insert,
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
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

const SCHEMA = `
import { collection, date, defineSchema, eq, inList, or, relation, text, user, bool } from '@ferrobase/client/schema'
const member = () => inList(user.role, ['owner', 'admin', 'member'])
export default defineSchema({
    notes: collection({
        fields: { title: text(), owner: relation('users'), shared: bool() },
        rules: {
            read: row => or(eq(row.owner, user.id), eq(row.shared, true)),
            create: member,
            update: member,
        },
    }),
    comments: collection({
        fields: {
            note: relation('notes', { required: true, onDelete: 'cascade' }),
            parent_id: relation('comments', { onDelete: 'cascade' }),
            body: text({ required: true }),
            resolved_at: date(),
            author: relation('users', { onDelete: 'setNull' }),
            author_name: text(),
            created_at: date({ required: true }),
        },
        indexes: [{ fields: ['note', 'id'] }, { fields: ['parent_id'] }],
        rules: { read: member, create: row => eq(row.author, user.id), update: member },
    }),
})
`

const SERVER = `
import { can, cron, db, hooks, jobs, kv, log, newId, push, reject, routes, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { bindComments } from '@tinycld/core/server/comments'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

provideNotificationKinds('widgets', [{
    package: 'widgets',
    type: 'comment_mention',
    access: 'record',
    isMutable: true,
    canRead: async (reader, { id }, db) => {
        const note = await db.get('widgets/notes', id)
        return note !== null && can(reader, 'read', 'widgets/notes', note)
    },
}])
const notifications = bindNotifications({ jobs, log, newId, push }, 'widgets')
bindComments({ cron, hooks, kv, reject, notifications }, {
    collection: 'widgets/comments',
    target: { collection: 'widgets/notes', field: 'note' },
    type: 'comment_mention',
    pathOf: ({ note }) => '/a/widgets/' + note,
})

const text = { type: 'text' }
provideAutomation(
    'widgets',
    {
        actions: [
            {
                id: 'reply',
                label: 'Comment on the record',
                kind: 'native',
                params: [{ key: 'body', type: 'text', required: true }],
            },
            { id: 'peek', label: 'Read the record', kind: 'native' },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: {},
        actions: {
            // All that an action can get of the record, as the reason of a skip, which the history shows
            peek: {
                async run({ db: ofOwner, record, row, skip }) {
                    const note = await ofOwner.get('widgets/notes', record.target_id)
                    skip('saw ' + (note?.title ?? 'nothing') + ' ' + JSON.stringify(await row()))
                },
            },
            reply: {
                async run({ owner, params: { body }, record, write }) {
                    await write(tx => tx.create('widgets/comments', {
                        note: record.target_id,
                        parent_id: null,
                        body,
                        resolved_at: null,
                        author: owner.id,
                        author_name: null,
                        created_at: 1,
                    }))
                },
            },
        },
    }
)

routes.post('/runs', async (request, { admin }) => {
    const { rule } = await request.json()
    return Response.json(await admin.db.find('core/rule_runs', { where: { rule: { _eq: rule } } }))
}, { public: true })
`

const TRIGGER = 'core:mentioned-in-comment'
const NOTES = 'widgets/notes'
const COMMENTS = 'widgets/comments'
const RULES = 'core/rules'

type Name = 'owner' | 'admin' | 'member' | 'other' | 'disabled'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let note: string
const by = {} as Record<Name, SignedInClient>
const made: { client: SignedInClient; id: string }[] = []

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    by.owner = await clients.signIn('owner')
    by.admin = await clients.signIn('admin')
    for (const name of ['member', 'other', 'disabled'] as const) {
        by[name] = await clients.signIn('member')
    }
    await asManager('PATCH', by.disabled)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

beforeEach(async () => {
    // The rules of the test before must not run again
    for (const { client, id } of made.splice(0)) {
        await update(client, RULES, id, { enabled: false })
    }
    note = await makeNote(true)
})

async function makeNote(shared: boolean): Promise<string> {
    const id = newId()
    await insert(by.owner, NOTES, { id, title: 'Plan', owner: by.owner.id, shared })
    return id
}

const NOTIFY = { ref: 'core:notify', params: { title: 'You were named' } }
const replyTo = ({ id }: SignedInClient) => ({
    ref: 'widgets:reply',
    params: { body: `[[@${id}]]` },
})

async function addRule(client: SignedInClient, scope: 'personal' | 'org', action: Row = NOTIFY) {
    const id = newId()
    await insert(client, RULES, {
        id,
        name: 'rule',
        scope,
        owner: client.id,
        trigger_ref: TRIGGER,
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ...action }],
    })
    made.push({ client, id })
    return id
}

const mentioning = (people: readonly SignedInClient[]) =>
    people.map(({ id }) => `[[@${id}]]`).join(' ')

async function comment(
    author: SignedInClient,
    people: readonly SignedInClient[],
    place: string = note
) {
    const id = newId()
    await insert(author, COMMENTS, {
        id,
        note: place,
        parent_id: null,
        body: `Look ${mentioning(people)}`,
        resolved_at: null,
        author: author.id,
        author_name: null,
        created_at: 1,
    })
    await settleJobs(server)
    return id
}

async function runsOf(client: SignedInClient, rule: string) {
    const all = await rows(client, 'core/rule_runs')
    return all.filter(run => run.rule === rule)
}

/** With the server, for a rule whose owner cannot sign in any more. */
async function storedRuns(rule: string): Promise<Row[]> {
    const answer = await server.fetch('/api/widgets/runs', {
        method: 'POST',
        body: JSON.stringify({ rule }),
    })
    expect(answer.ok, await answer.clone().text()).toBe(true)
    return answer.json()
}

const commentsOf = async (place: string) =>
    (await rows(by.owner, COMMENTS)).filter(row => row.note === place)

const summary = (place: string) => ({ target_collection: NOTES, target_id: place })

describe('who the trigger is for', () => {
    test('a personal rule runs for the mentions of its own user only', async () => {
        const ofMember = await addRule(by.member, 'personal')
        const ofOther = await addRule(by.other, 'personal')
        await comment(by.admin, [by.member])
        expect(await runsOf(by.member, ofMember)).toMatchObject([
            { matched: true, trigger_summary: summary(note), results: [{ status: 'ok' }] },
        ])
        expect(await runsOf(by.other, ofOther)).toEqual([])
    })

    test('a rule of the organization runs for the mentions of each user', async () => {
        const rule = await addRule(by.admin, 'org')
        await comment(by.owner, [by.member, by.other])
        const runs = await runsOf(by.admin, rule)
        expect(runs.map(run => run.trigger_summary)).toEqual([summary(note), summary(note)])
    })

    test('an edit starts it for the new person only', async () => {
        const ofMember = await addRule(by.member, 'personal')
        const ofOther = await addRule(by.other, 'personal')
        const id = await comment(by.admin, [by.member])
        await update(by.admin, COMMENTS, id, { body: mentioning([by.member, by.other]) })
        await settleJobs(server)
        expect(await runsOf(by.member, ofMember)).toHaveLength(1)
        expect(await runsOf(by.other, ofOther)).toHaveLength(1)
    })

    // As for the notification
    test('no rule runs for a mention of oneself, of a disabled user, or with no access', async () => {
        const ofMember = await addRule(by.member, 'personal')
        const ofOrg = await addRule(by.admin, 'org')
        await comment(by.member, [by.member, by.disabled])
        const secret = await makeNote(false)
        await comment(by.owner, [by.member], secret)
        expect(await runsOf(by.member, ofMember)).toEqual([])
        expect(await runsOf(by.admin, ofOrg)).toEqual([])
    })

    test('a user who switched the notification off still has the rule', async () => {
        await insert(by.other, 'core/user_preferences', {
            id: newId(),
            user: by.other.id,
            app: 'notifications',
            name: 'off.comment_mention',
            value: true,
        })
        const rule = await addRule(by.other, 'personal')
        await comment(by.admin, [by.other])
        expect(await runsOf(by.other, rule)).toHaveLength(1)
    })
})

/** The mention is stored, and `change` is there before a rule runs for it. */
async function mentionThenChange(person: SignedInClient, change: () => Promise<unknown>) {
    // The job that starts the rules gets a time in the future. So the change cannot come after it
    withDatabase(server, database =>
        database.exec(`CREATE TRIGGER hold_rules AFTER INSERT ON _jobs WHEN NEW.name = '${DISPATCH_JOB}'
            BEGIN UPDATE _jobs SET run_at = run_at + 60000 WHERE id = NEW.id; END`)
    )
    await comment(by.owner, [person])
    const stored = await rows(person, 'core/comment_mentions')
    expect(stored.filter(mention => mention.target_id === note)).toHaveLength(1)
    await change()
    expect(jobsThatWait()).toBeGreaterThan(0)
    withDatabase(server, database => database.exec('DROP TRIGGER hold_rules'))
    await settleJobs(server, { delayed: DISPATCH_JOB })
    expect(jobsThatWait()).toBe(0)
}

const jobsThatWait = () =>
    withDatabase(server, database =>
        database
            .prepare("SELECT id FROM _jobs WHERE name = ? AND state = 'waiting'")
            .all(DISPATCH_JOB)
    ).length

const unshare = () => update(by.owner, NOTES, note, { shared: false })

async function asManager(method: 'PATCH' | 'DELETE', { id, connection }: SignedInClient) {
    // The end of the session is an error of an open connection
    connection.close()
    const answer = await by.owner.fetch(`/api/auth/admin/users/${id}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'PATCH' && { body: JSON.stringify({ disabled: true }) }),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

describe('what changed between the mention and the run', () => {
    const NAMED = {
        ref: 'core:notify',
        params: {
            title: 'In {{ target_collection }} {{ target_id }}',
            body: '[{{ title }}{{ name }}{{ record }}]',
        },
    }
    const noticesOf = async (client: SignedInClient) =>
        (await rows(client, 'core/notifications')).filter(
            row => row.title === `In ${NOTES} ${note}`
        )
    const results = async (client: SignedInClient, rule: string) =>
        (await runsOf(client, rule)).map(run => run.results)
    const saw = (what: string) => [
        [{ ref: 'widgets:peek', status: 'skipped', message: expect.stringContaining(what) }],
    ]

    test('with the record still open, an action of the owner reads it', async () => {
        const peek = await addRule(by.member, 'personal', { ref: 'widgets:peek', params: {} })
        await mentionThenChange(by.member, async () => {})
        expect(await results(by.member, peek)).toEqual(saw('saw Plan'))
    })

    test('a person who lost the record gets no content of it through an action', async () => {
        const peek = await addRule(by.member, 'personal', { ref: 'widgets:peek', params: {} })
        await addRule(by.member, 'personal', NAMED)
        await mentionThenChange(by.member, unshare)
        expect(await results(by.member, peek)).toEqual(saw('saw nothing'))
        expect(JSON.stringify(await results(by.member, peek))).not.toContain('Plan')
        const notices = await noticesOf(by.member)
        expect(notices).toMatchObject([{ body: '[]' }])
        expect(JSON.stringify(notices)).not.toContain('Plan')
    })

    test.each([
        ['disabled', 'PATCH'],
        ['deleted', 'DELETE'],
    ] as const)('no rule starts for a person who is %s now', async (_state, method) => {
        const person = await clients.signIn('member')
        const ofOrg = await addRule(by.admin, 'org')
        const own = await addRule(person, 'personal')
        // The person cannot turn the rule off after this test
        made.pop()
        await mentionThenChange(person, () => asManager(method, person))
        expect(await runsOf(by.admin, ofOrg)).toEqual([])
        // The person cannot sign in any more, so the history is read as the server
        expect(await storedRuns(own)).toEqual([])
    })
})

describe('a rule that writes a mention', () => {
    test('does not start itself', async () => {
        await addRule(by.admin, 'org', replyTo(by.other))
        await comment(by.owner, [by.member])
        // The comment of the owner, and the one of the rule
        expect(await commentsOf(note)).toHaveLength(2)
    })

    test('and rules that start each other stop', async () => {
        const ofMember = await addRule(by.member, 'personal', replyTo(by.other))
        const ofOther = await addRule(by.other, 'personal', replyTo(by.member))
        // A new comment has new mention rows, so only the depth of the chain ends this
        await comment(by.admin, [by.member])
        expect(await commentsOf(note)).toHaveLength(5)
        expect(await runsOf(by.member, ofMember)).toHaveLength(2)
        expect(await runsOf(by.other, ofOther)).toHaveLength(2)
    })
})

test('the rule builder offers it with the place of the mention and no text', async () => {
    const answer = await by.member.connection.call('core.automationCatalog', null)
    const { triggers } = answer as { triggers: { ref: string }[] }
    expect(triggers.find(({ ref }) => ref === TRIGGER)).toEqual({
        ref: TRIGGER,
        pkg: 'core',
        label: "I'm mentioned in a comment",
        collection: 'core/comment_mentions',
        fields: [
            { key: 'target_collection', label: 'Comment type', type: 'text' },
            { key: 'target_id', label: 'Record', type: 'text' },
        ],
    })
})
