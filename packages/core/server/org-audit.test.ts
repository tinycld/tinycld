import { connect, newId, type Row } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    connectAs,
    settleJobs,
    startCoreServer,
    startWithJobs,
    syncUrl,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { memberActions } from '@tinycld/core/shared/internal/lib/member-actions'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

/** The entries of a record, in no order: two can have the same millisecond. */
async function entriesOf(manager: Client, record: string) {
    const all = await rows(manager, 'core/audit_logs')
    return all.filter(entry => entry.resource_id === record)
}

/** The one entry of a record with this verb. */
async function entryOf(manager: Client, record: string, verb: string) {
    const found = (await entriesOf(manager, record)).filter(entry => entry.verb === verb)
    expect(found, `the entries "${verb}" of ${record}`).toHaveLength(1)
    return found[0]
}

const redacted = { before: '[redacted]', after: '[redacted]', redacted: true }

describe('the collections of core', () => {
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: Client
    let admin: Client
    let member: Client

    beforeAll(async () => {
        server = await startCoreServer()
        clients = testClients(server)
        owner = await clients.signIn('owner')
        admin = await clients.signIn('admin')
        member = await clients.signIn('member')
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
    })

    const shared = () => ({
        id: newId(),
        name: 'Urgent',
        color: 'red',
        scope: 'shared',
        user: null,
    })
    const personal = (user: Client) => ({ ...shared(), scope: 'personal', user: user.id })
    const setting = (app: string, name: string) => ({ id: newId(), app, name, value: 'one' })

    test('an entry has the person, the record and the time', async () => {
        // A user of the seed: a user of `signIn` has no name
        const user = await server.signInAs('user@tinycld.org')
        const connection = await connectAs(server, user)
        onTestFinished(() => connection.close())
        const before = Date.now()
        const label = await insert({ id: user.id, connection }, 'core/labels', shared())
        const [entry] = await entriesOf(owner, label.id)
        expect(entry).toMatchObject({
            actor: user.id,
            actor_name: 'Test User',
            verb: 'created',
            resource_type: 'core/labels',
            resource_id: label.id,
            resource_label: 'Urgent',
            changes: null,
            snapshot: null,
            metadata: null,
        })
        expect(entry?.created).toBeGreaterThanOrEqual(before)
        expect(entry?.created).toBeLessThanOrEqual(Date.now())
    })

    test('a label, a setting, a group and the rows of a user give entries', async () => {
        const group = { id: newId(), name: 'Designers', description: '' }
        const cases: [Client, string, Row & { id: string }, string | null][] = [
            [owner, 'core/labels', { ...shared(), name: 'Later' }, 'Later'],
            [owner, 'core/settings', setting('widgets', 'theme'), 'widgets:theme'],
            [owner, 'user_groups', group, 'Designers'],
            // A user of `signIn` has no name
            [
                owner,
                'group_members',
                { id: newId(), group_id: group.id, user: member.id },
                'Designers',
            ],
            [
                owner,
                'core/org_pkg_access',
                { id: newId(), user: member.id, pkg: 'widgets', access: 'none' },
                'widgets',
            ],
        ]
        for (const [client, address, row, resource_label] of cases) {
            await insert(client, address, row)
            expect(await entriesOf(owner, row.id), address).toEqual([
                expect.objectContaining({
                    actor: client.id,
                    verb: 'created',
                    resource_type: address,
                    resource_label,
                }),
            ])
        }
    })

    test('a member of a group and an access to an app have the names in the label', async () => {
        const person = await server.signInAs('user@tinycld.org')
        const group = { id: newId(), name: 'Painters', description: '' }
        await insert(owner, 'user_groups', group)
        const seat = await insert(owner, 'group_members', {
            id: newId(),
            group_id: group.id,
            user: person.id,
        })
        expect(await entryOf(owner, seat.id, 'created')).toMatchObject({
            resource_label: 'Painters: Test User',
        })
        const access = await insert(owner, 'core/org_pkg_access', {
            id: newId(),
            user: person.id,
            pkg: 'widgets',
            access: 'none',
        })
        expect(await entryOf(owner, access.id, 'created')).toMatchObject({
            resource_label: 'Test User: widgets',
        })
        // The group is gone when the log writes the entries of its members
        await remove(owner, 'user_groups', group.id)
        expect(await entryOf(owner, seat.id, 'deleted')).toMatchObject({
            resource_label: 'Test User',
        })
    })

    // The server takes at most 100 values in one list of a filter
    test('each of many members that one write adds has its name in the label', async () => {
        const person = await server.signInAs('user@tinycld.org')
        const groups = Array.from({ length: 120 }, (_, index) => ({
            id: newId(),
            name: `Crew ${index}`,
            description: '',
        }))
        await owner.connection.write(
            groups.map(row => ({ op: 'insert' as const, collection: 'user_groups', row }))
        )
        const seats = groups.map(({ id }) => ({ id: newId(), group_id: id, user: person.id }))
        await owner.connection.write(
            seats.map(row => ({ op: 'insert' as const, collection: 'group_members', row }))
        )
        const entries = new Map(
            (await rows(owner, 'core/audit_logs')).map(entry => [entry.resource_id, entry])
        )
        expect(seats.map(({ id }) => entries.get(id)?.resource_label)).toEqual(
            groups.map(({ name }) => `${name}: Test User`)
        )
    })

    test('an entry says that it came with an API token or from an administrator', async () => {
        const authOf = () =>
            createAuth({
                url: server.url,
                storage: memoryStorage(),
                plainStorage: memoryStorage(),
            })
        const own = authOf()
        await own.signIn('user@tinycld.org', 'TestUser1234!')
        await own.reauth({ password: 'TestUser1234!' })
        const { token } = await own.createApiToken({
            name: 'Script',
            scopes: ['read', 'write'],
            expiresInDays: null,
        })
        const id = own.user?.id
        if (id === undefined) throw new Error('nobody is signed in')

        const send = (path: string, body: unknown) =>
            fetch(`${server.url}/api/ferrobase/v1/records/${path}`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Idempotency-Key': newId(),
                },
                body: JSON.stringify(body),
            })
        const row = shared()
        const written = await send('write', {
            ops: [{ op: 'insert', collection: 'core/labels', row }],
        })
        expect(written.status).toBe(200)
        const actor = { actor: id, actor_name: 'Test User' }
        expect(await entryOf(owner, row.id, 'created')).toMatchObject({
            ...actor,
            via: 'api_token',
        })
        // The token of a manager reads the log too, and no entry has the token
        const log = await send('query', {
            collection: 'core/audit_logs',
            where: { resource_id: { _eq: row.id } },
        })
        const text = await log.text()
        expect(JSON.parse(text).records).toEqual([expect.objectContaining({ via: 'api_token' })])
        expect(text).not.toContain(token)

        const manager = authOf()
        await manager.signIn('admin@tinycld.org', 'AdminPass1234!')
        await manager.reauth({ password: 'AdminPass1234!' })
        await manager.impersonate(id)
        const acting = connect({ url: syncUrl(server), auth: manager })
        onTestFinished(() => acting.close())
        const other = await insert({ id, connection: acting }, 'core/labels', shared())
        expect(await entryOf(owner, other.id, 'created')).toMatchObject({
            ...actor,
            via: 'impersonation',
        })

        const plain = await insert(owner, 'core/labels', shared())
        expect(await entryOf(owner, plain.id, 'created')).toMatchObject({ via: null })
    })

    test('the delete of a group gives an entry for each member that goes with it', async () => {
        const group = { id: newId(), name: 'Drivers', description: '' }
        await insert(owner, 'user_groups', group)
        const values = { group_id: group.id, user: member.id }
        const row = await insert(owner, 'group_members', { id: newId(), ...values })
        await remove(owner, 'user_groups', group.id)
        expect(await entryOf(owner, row.id, 'deleted')).toMatchObject({
            actor: owner.id,
            snapshot: values,
        })
    })

    test('a label on a record gives no entry, and the delete of the label gives its own', async () => {
        const label = await insert(owner, 'core/labels', shared())
        const assignment = () => ({
            id: newId(),
            label: label.id,
            user: member.id,
            collection: 'widgets/parts',
            record_id: newId(),
        })
        const removed = await insert(member, 'core/label_assignments', assignment())
        await remove(member, 'core/label_assignments', removed.id)
        const deletedWithLabel = await insert(member, 'core/label_assignments', assignment())
        await remove(owner, 'core/labels', label.id)
        // The entry of the last write is there, so an entry of an earlier one would be there too
        expect(await entryOf(owner, label.id, 'deleted')).toMatchObject({ actor: owner.id })
        for (const { id } of [removed, deletedWithLabel]) {
            expect(await entriesOf(owner, id)).toEqual([])
        }
    })

    test('a setting whose app or name tells of a secret does not show its value', async () => {
        for (const [app, name] of [
            ['widgets', 'API_Token'],
            ['widgets', 'smtp_password'],
            ['Secrets', 'one'],
        ] as const) {
            const row = await insert(owner, 'core/settings', setting(app, name))
            await update(owner, 'core/settings', row.id, { value: 'two' })
            expect((await entryOf(owner, row.id, 'updated'))?.changes).toEqual({
                value: redacted,
            })
        }
    })

    // 64 KiB of JSON, the largest value of a setting
    test('the log keeps each legal value of a setting whole', async () => {
        const [text, list] = ['x'.repeat(65_534), ['y'.repeat(65_532)]]
        const row = { ...setting('widgets', 'large'), value: text }
        await insert(owner, 'core/settings', row)
        await update(owner, 'core/settings', row.id, { value: list })
        expect((await entryOf(owner, row.id, 'updated'))?.changes).toEqual({
            value: { before: text, after: list },
        })
    })

    test('a rename to or from a secret name does not show the value', async () => {
        for (const [before, after] of [
            ['renamed_token', 'plain'],
            ['also_plain', 'new_token'],
        ] as const) {
            const row = await insert(owner, 'core/settings', setting('widgets', before))
            await update(owner, 'core/settings', row.id, { name: after, value: 'two' })
            expect((await entryOf(owner, row.id, 'updated'))?.changes).toEqual({
                name: { before, after },
                value: redacted,
            })
        }
    })

    test('a label stays shared or personal', async () => {
        const fixed = { code: 'rejected', reason: 'label_scope_fixed' }
        const ofAll = await insert(admin, 'core/labels', shared())
        const own = await insert(admin, 'core/labels', personal(admin))
        await expect(
            update(admin, 'core/labels', ofAll.id, { scope: 'personal', user: admin.id })
        ).rejects.toMatchObject(fixed)
        await expect(
            update(admin, 'core/labels', own.id, { scope: 'shared', user: null })
        ).rejects.toMatchObject(fixed)
        for (const label of [ofAll, own]) {
            // The refused change has no entry
            expect(await entriesOf(owner, label.id)).toHaveLength(1)
            await update(admin, 'core/labels', label.id, { name: 'Renamed' })
            expect(await entriesOf(owner, label.id)).toHaveLength(2)
        }
        expect(await entryOf(owner, ofAll.id, 'updated')).toMatchObject({
            resource_label: 'Renamed',
            changes: { name: { before: 'Urgent', after: 'Renamed' } },
        })
    })

    // Each manager reads the log, and no manager reads the personal label of another user
    test('the log does not show the name of a personal label', async () => {
        const { id } = await insert(member, 'core/labels', {
            ...personal(member),
            name: 'Private 1',
        })
        await update(member, 'core/labels', id, { name: 'Private 2' })
        await remove(member, 'core/labels', id)
        const entry = { actor: member.id, resource_label: null }
        expect(await entryOf(owner, id, 'created')).toMatchObject(entry)
        expect(await entryOf(owner, id, 'updated')).toMatchObject({
            ...entry,
            changes: { name: redacted },
        })
        expect(await entryOf(owner, id, 'deleted')).toMatchObject({
            ...entry,
            snapshot: { name: '[redacted]', color: 'red', scope: 'personal', user: member.id },
        })
        expect(JSON.stringify(await entriesOf(owner, id))).not.toContain('Private')
    })
})

const SCHEMA = `
import { and, collection, date, defineSchema, eq, json, relation, text, user } from '@ferrobase/client/schema'
const own = row => eq(row.owner, user.id)
export default defineSchema({
    parts: collection({
        fields: { title: text({ required: true }), token: text(), tags: json(), owner: relation('users'), updated: date() },
        rules: { read: () => and(), create: own, update: own, delete: own },
    }),
    tools: collection({
        fields: { name: text(), title: text(), address: text(), label_name: text(), restock: text(), actor: relation('users') },
        rules: { read: () => and(), create: () => and(), update: () => and() },
    }),
    visits: collection({ fields: { note: text() }, rules: { read: () => and(), create: () => and() } }),
})
`

const SERVER = `
import { codes, hooks, jobs, reject, routes, rpc } from 'ferrobase:server'
import { auditCollection, auditEvent } from '@tinycld/core/server/audit'

hooks.beforeCommit('widgets/tools', async ({ changes, db }) => {
    for (const { record } of changes) {
        if (record?.label_name === 'part') await db.create('widgets/parts', { title: 'From a tool' })
        if (record?.label_name === 'label') {
            await db.create('core/labels', { name: 'x', color: 'red', scope: 'shared' })
        }
        if (record?.label_name === 'visit') await db.create('widgets/visits', { id: record.title })
    }
})
hooks.before('widgets/visits', 'create', ({ record, user, authority, origin }) => {
    record.note = [origin, authority, user?.id].join(' ')
})
auditCollection({ hooks }, 'widgets/parts', { label: 'title', redact: ['token'] })
auditCollection({ hooks }, 'widgets/tools', { redact: ['name'] })
hooks.beforeCommit('widgets/parts', ({ changes }) => {
    if (changes.some(({ record }) => record?.title === 'Too late')) throw reject('too_late', 'Too late')
})

rpc.define('widgets.make', async ({ id }, ctx) => {
    // Full authority: no rule permits a part with no owner
    await ctx.admin.db.create('widgets/parts', { id, title: 'Made' })
})
routes.post('/parts/:id', async (_request, ctx) => {
    // Full authority: no rule permits a part with no owner
    await ctx.admin.db.create('widgets/parts', { id: ctx.params.id, title: 'Made' })
    return new Response(null, { status: 204 })
})
jobs.define('make', async ({ payload, db }) => {
    await db.create('widgets/parts', { id: payload.id, title: 'Made' })
})
rpc.define('widgets.makeInJob', async ({ id }) => {
    await jobs.enqueue('make', { id })
})
rpc.define('widgets.report', ({ id, actor }, ctx) =>
    auditEvent(ctx.admin.db, {
        key: null, verb: 'reported', resourceType: 'widgets/parts', resourceId: id, actor,
    })
)
rpc.define('widgets.changeLabel', async ({ id, set }, ctx) => {
    // Full authority: no rule permits these changes
    await ctx.admin.db.update('core/labels', id, set)
})
hooks.after('widgets/tools', 'create', async ({ record, seq, db }) => {
    const { restock: id, actor } = record
    if (id === null) return
    const writer = actor === null ? db : db.as({ id: actor, role: 'member' })
    await writer.create('widgets/parts', { id, title: 'Restocked', owner: actor })
    await auditEvent(db, {
        key: record.id + ':' + seq,
        verb: 'restocked', resourceType: 'widgets/parts', resourceId: id, label: 'Bolt', actor, metadata: { from: 'depot' },
    })
})

// What two runs of a hook for one commit do: at the same time, and one after the other
const checkTwice = async ({ record, seq, db }) => {
    if (record.label_name !== 'twice') return
    const run = (to, verb) =>
        auditEvent(to, {
            key: record.id + ':' + seq, verb, resourceType: 'widgets/tools', resourceId: record.id, actor: null,
        })
    await Promise.all([run(db, 'checked'), run(db, 'checked')])
    await run(db, 'counted')
    await db.transaction(async tx => {
        await run(tx, 'counted')
        // It is there only when the entry that exists did not end the hook or the transaction
        await tx.create('widgets/parts', { title: 'Done ' + record.id })
    })
}
hooks.after('widgets/tools', 'create', checkTwice)
hooks.after('widgets/tools', 'update', checkTwice)

const noteCaller = ({ user, record, seq, db }) =>
    auditEvent(db, {
        key: record.id + ':' + seq,
        verb: 'seen', resourceType: 'widgets/visits', resourceId: record.id, actor: null,
        metadata: { caller: user === null ? null : user.id },
    })
hooks.after('widgets/visits', 'create', noteCaller)
// A deleted user keeps the row, so a delete is an update too
hooks.after('users', 'update', noteCaller)
rpc.define('widgets.visit', async ({ id }, ctx) => {
    // Full authority: the test is about the user of such a write
    await ctx.admin.db.create('widgets/visits', { id })
})
routes.post('/visits/:id', async (_request, ctx) => {
    // Full authority: the test is about the user of such a write
    await ctx.admin.db.create('widgets/visits', { id: ctx.params.id })
    return new Response(null, { status: 204 })
})

// The sign-in of a visitor: the only way to an account and a session of the kind \`package\`
routes.post('/codes', async (request) => {
    const { email } = await request.json()
    return Response.json(await codes.issue({
        purpose: 'visit', subject: email, ttl: 60_000, proof: 'email', mail: { subject: 'Code', text: '{code}' },
    }))
}, { public: true })
routes.post('/sessions', async (request, ctx) => {
    const { id, code } = await request.json()
    const email = await codes.redeem({ id, code, purpose: 'visit' })
    const { user } = await ctx.auth.users.ensure({ email, role: 'guest' })
    return Response.json(await ctx.auth.sessions.start(user.id, { reason: 'A visit' }))
}, { public: true })
`

describe('the collections of a feature package', () => {
    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient
    let member: SignedInClient

    beforeAll(async () => {
        app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
        addPage(app)
        app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
        server = await startWithJobs(() =>
            startServer({ app: app.dir, binary: app.binary, env: 'test' })
        )
        clients = testClients(server)
        owner = await clients.signIn('owner')
        member = await clients.signIn('member')
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
        app?.remove()
    })

    const part = (user: Client) => ({
        id: newId(),
        title: 'Bolt',
        token: 'secret-1',
        tags: ['a,b'],
        owner: user.id,
    })
    const tool = (values: Row) => ({ id: newId(), ...values })

    test('a create, an update and a delete give an entry each, with no secret', async () => {
        const { id } = await insert(member, 'widgets/parts', part(member))
        const change = { title: 'Nut', token: 'secret-2', tags: ['a', 'b'] }
        await update(member, 'widgets/parts', id, change)
        await remove(member, 'widgets/parts', id)
        const entry = { actor: member.id, resource_type: 'widgets/parts', resource_id: id }
        expect(await entryOf(owner, id, 'created')).toMatchObject({
            ...entry,
            resource_label: 'Bolt',
            changes: null,
            snapshot: null,
        })
        const updated = await entryOf(owner, id, 'updated')
        expect(updated).toMatchObject({ ...entry, resource_label: 'Nut', snapshot: null })
        expect(updated?.changes).toEqual({
            title: { before: 'Bolt', after: 'Nut' },
            token: redacted,
            tags: { before: ['a,b'], after: ['a', 'b'] },
        })
        const deleted = await entryOf(owner, id, 'deleted')
        expect(deleted).toMatchObject({ ...entry, resource_label: 'Nut', changes: null })
        expect(deleted?.snapshot).toEqual({
            title: 'Nut',
            token: '[redacted]',
            tags: ['a', 'b'],
            owner: member.id,
        })
        const log = await entriesOf(owner, id)
        expect(log).toHaveLength(3)
        expect(JSON.stringify(log)).not.toContain('secret-')
    })

    // The log refuses a field name that a record does not have, so each record must have all its fields
    test('a record that leaves fields out has them as null', async () => {
        const id = newId()
        await insert(member, 'widgets/parts', { id, title: 'Bolt', owner: member.id })
        await update(member, 'widgets/parts', id, { title: 'Nut' })
        await remove(member, 'widgets/parts', id)
        expect((await entryOf(owner, id, 'updated'))?.changes).toEqual({
            title: { before: 'Bolt', after: 'Nut' },
        })
        expect((await entryOf(owner, id, 'deleted'))?.snapshot).toEqual({
            title: 'Nut',
            token: '[redacted]',
            tags: null,
            owner: member.id,
        })
    })

    // `diff.test.ts` has the limits
    test('an entry has the start of a long text, also in its label', async () => {
        const [first, second] = ['a'.repeat(300_000), 'b'.repeat(300_000)]
        const { id } = await insert(member, 'widgets/parts', { ...part(member), title: first })
        await update(member, 'widgets/parts', id, { tags: ['c'] })
        await update(member, 'widgets/parts', id, { title: second })
        await remove(member, 'widgets/parts', id)
        const cut = (letter: string, length: number) =>
            `${letter.repeat(length)}… [cut, 300000 characters in all]`
        const log = await entriesOf(owner, id)
        expect(log).toHaveLength(4)
        expect(new Set(log.map(entry => entry.resource_label))).toEqual(
            new Set([cut('a', 200), cut('b', 200)])
        )
        expect(log.find(entry => entry.resource_label === cut('b', 200) && entry.changes)).toEqual(
            expect.objectContaining({
                changes: { title: { before: cut('a', 2_000), after: cut('b', 2_000) } },
            })
        )
        expect((await entryOf(owner, id, 'deleted'))?.snapshot).toMatchObject({
            title: cut('b', 2_000),
            token: '[redacted]',
        })
    })

    test('a refused change gives no entry', async () => {
        const { id } = await insert(owner, 'widgets/parts', part(owner))
        const change = { title: 'x' }
        await expect(update(member, 'widgets/parts', id, change)).rejects.toMatchObject(denied)
        expect(await entriesOf(owner, id)).toHaveLength(1)
    })

    test('a change of only the date of the row gives no entry', async () => {
        const { id } = await insert(member, 'widgets/parts', part(member))
        await update(member, 'widgets/parts', id, { updated: 5 })
        expect(await rows(member, 'widgets/parts')).toContainEqual(
            expect.objectContaining({ id, updated: 5 })
        )
        expect(await entriesOf(owner, id)).toHaveLength(1)
    })

    test('a refusal after the entry is written leaves no entry', async () => {
        const row = { ...part(member), title: 'Too late' }
        await expect(insert(member, 'widgets/parts', row)).rejects.toMatchObject({
            reason: 'too_late',
        })
        expect(await entriesOf(owner, row.id)).toEqual([])
    })

    // The screen shows "System" only for an event that had no person
    test('an event of a user who does not exist differs from one with no actor', async () => {
        for (const [actor, actor_name] of [
            [newId(), ''],
            [null, null],
        ]) {
            const id = newId()
            await member.connection.call('widgets.report', { id, actor })
            expect(await entriesOf(owner, id)).toMatchObject([{ actor: null, actor_name }])
        }
    })

    test('no code changes the scope or the user of a label, also with full authority', async () => {
        const id = newId()
        const label = { id, name: 'Mine', color: 'red', scope: 'personal', user: member.id }
        await insert(member, 'core/labels', label)
        for (const set of [
            { user: owner.id },
            { scope: 'shared' },
            { scope: 'shared', user: null },
        ]) {
            await expect(
                member.connection.call('widgets.changeLabel', { id, set }),
                JSON.stringify(set)
            ).rejects.toMatchObject({ reason: 'label_scope_fixed' })
        }
        await member.connection.call('widgets.changeLabel', { id, set: { color: 'blue' } })
    })

    test('one write of many records gives an entry for each', async () => {
        const parts = [part(member), part(member), part(member)]
        await member.connection.write(
            parts.map(row => ({ op: 'insert', collection: 'widgets/parts', row })),
            { jsonFields: new Set(['tags']) }
        )
        for (const { id } of parts) expect(await entriesOf(owner, id)).toHaveLength(1)
    })

    test('the label is the first name field that has a value and is not redacted', async () => {
        for (const [values, label] of [
            [{ name: 'hidden', title: 'Hammer', address: 'Shelf 1' }, 'Hammer'],
            [{ name: 'hidden', title: '', address: 'Shelf 1' }, 'Shelf 1'],
            [{ name: 'hidden' }, null],
        ] as [Row, string | null][]) {
            const { id } = await insert(member, 'widgets/tools', tool(values))
            expect(await entriesOf(owner, id)).toMatchObject([{ resource_label: label }])
        }
    })

    test('a write with full authority in a call of a user gives an entry of that user', async () => {
        const id = newId()
        await member.connection.call('widgets.make', { id })
        expect(await entriesOf(owner, id)).toMatchObject([{ verb: 'created', actor: member.id }])
    })

    test('a write with full authority in a route that a user calls gives an entry of that user', async () => {
        const id = newId()
        const user = await server.signIn({ role: 'member' })
        const answer = await user.fetch(`/api/widgets/parts/${id}`, { method: 'POST' })
        expect(answer.status).toBe(204)
        expect(await entriesOf(owner, id)).toMatchObject([{ verb: 'created', actor: user.id }])
    })

    test('a write of a job has no user, also when a user started the job, so it gives no entry', async () => {
        const id = newId()
        await member.connection.call('widgets.makeInJob', { id })
        await settleJobs(server)
        expect(await rows(owner, 'widgets/parts')).toContainEqual(expect.objectContaining({ id }))
        expect(await entriesOf(owner, id)).toEqual([])
    })

    // Also a write through `db.as(user)`: the hook gets no user for it
    test('a write of an after hook gives an entry only through auditEvent', async () => {
        for (const actor of [null, member.id]) {
            const restock = newId()
            await insert(member, 'widgets/tools', tool({ restock, actor }))
            await untilPasses(async () => expect(await entriesOf(owner, restock)).not.toEqual([]))
            expect(await entriesOf(owner, restock)).toEqual([
                expect.objectContaining({
                    actor,
                    verb: 'restocked',
                    resource_type: 'widgets/parts',
                    resource_label: 'Bolt',
                    metadata: { from: 'depot' },
                }),
            ])
        }
    })

    test('an after hook that runs two times for a change gives one entry', async () => {
        const row = await insert(member, 'widgets/tools', tool({ label_name: 'twice' }))
        const verbs = async () => {
            await server.hooks.settled()
            const found = await entriesOf(owner, row.id)
            return found.map(({ verb }) => verb).filter(verb => verb !== 'created')
        }
        const runs = async () => {
            const parts = await rows(owner, 'widgets/parts')
            return parts.filter(({ title }) => title === `Done ${row.id}`).length
        }
        expect((await verbs()).sort()).toEqual(['checked', 'counted'])
        expect(await runs()).toBe(1)
        // The same record in another commit is another event
        await update(member, 'widgets/tools', row.id, { address: 'Shelf 2' })
        const expected = ['checked', 'checked', 'counted', 'counted', 'updated']
        expect((await verbs()).sort()).toEqual(expected)
        expect(await runs()).toBe(2)
    })

    test('each event with no key gives an entry', async () => {
        const id = newId()
        for (const _ of [1, 2]) await member.connection.call('widgets.report', { id, actor: null })
        expect(await entriesOf(owner, id)).toHaveLength(2)
    })

    /** The callers that the `after` hooks saw for the writes of a record. */
    async function callersOf(record: string) {
        await server.hooks.settled()
        const seen = (await entriesOf(owner, record)).filter(({ verb }) => verb === 'seen')
        return seen.map(({ metadata }) => metadata)
    }

    test('an after hook gets the user of a write of a client', async () => {
        const id = newId()
        await insert(member, 'widgets/visits', { id })
        expect(await callersOf(id)).toEqual([{ caller: member.id }])
    })

    test('an after hook gets the user of a function and of a route that write with full authority', async () => {
        const byFunction = newId()
        await member.connection.call('widgets.visit', { id: byFunction })
        expect(await callersOf(byFunction)).toEqual([{ caller: member.id }])

        const byRoute = newId()
        const answer = await member.fetch(`/api/widgets/visits/${byRoute}`, { method: 'POST' })
        expect(answer.status).toBe(204)
        expect(await callersOf(byRoute)).toEqual([{ caller: member.id }])
    })

    test('a write in a session of a package has its `via`, and a manager acts on its account', async () => {
        const post = (path: string, body: unknown) =>
            server.fetch(`/api/widgets/${path}`, {
                method: 'POST',
                // `fetch` of Node sends `Sec-Fetch-Mode`, so the server takes it for a browser and wants its origin
                headers: { Origin: new URL(server.url).origin },
                body: JSON.stringify(body),
            })
        const email = 'visitor@example.test'
        const { id: codeId } = await (await post('codes', { email })).json()
        const [mail] = await server.mail({ to: email })
        const code = mail?.text.match(/\d{6}/)?.[0]
        const session = await post('sessions', { id: codeId, code })
        expect(session.status, await session.clone().text()).toBe(200)
        const visitor = server.adopt(await session.json())

        const row = { id: newId(), title: 'Bolt', owner: visitor.id }
        const written = await visitor.fetch('/api/ferrobase/v1/records/write', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newId() },
            body: JSON.stringify({ ops: [{ op: 'insert', collection: 'widgets/parts', row }] }),
        })
        expect(written.status).toBe(200)
        expect(await entryOf(owner, row.id, 'created')).toMatchObject({
            actor: visitor.id,
            via: 'package',
        })

        const admin = (method: string, path: string, body?: unknown) =>
            owner.fetch(`/api/auth/admin/users${path}`, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: body === undefined ? undefined : JSON.stringify(body),
            })
        const { users } = await (await admin('GET', '?limit=100')).json()
        const account = users.find((user: { id: string }) => user.id === visitor.id)
        expect(account).toMatchObject({ state: 'package', role: 'guest' })

        // Each action that `memberActions` offers for this state, and the one that it hides
        const actions = memberActions(
            { id: owner.id, role: 'owner', isSuperuser: false },
            { id: visitor.id, role: 'guest', isSuperuser: false, state: 'package' },
            1
        )
        expect(actions).toMatchObject({ canInviteAgain: false, canSignOut: true })
        const path = `/${visitor.id}`
        expect((await admin('POST', `${path}/invite`, {})).ok).toBe(false)
        expect((await admin('PATCH', path, { role: 'member' })).ok).toBe(true)
        expect((await admin('POST', `${path}/password-reset`, {})).ok).toBe(true)
        expect((await admin('POST', `${path}/mfa-reset`)).ok).toBe(true)
        expect((await admin('POST', `${path}/sign-out`)).ok).toBe(true)
        expect((await admin('PATCH', path, { disabled: true })).ok).toBe(true)
        expect((await admin('PATCH', path, { disabled: false })).ok).toBe(true)
        expect((await admin('DELETE', path)).ok).toBe(true)
    })

    test('a before hook tells a write of a client, of server code and of a hook apart', async () => {
        const [byClient, byServer, byHook] = [newId(), newId(), newId()]
        await insert(member, 'widgets/visits', { id: byClient })
        await member.connection.call('widgets.visit', { id: byServer })
        await insert(member, 'widgets/tools', tool({ label_name: 'visit', title: byHook }))
        const visits = await rows(member, 'widgets/visits')
        const noteOf = (id: string) => visits.find(row => row.id === id)?.note
        expect(noteOf(byClient)).toBe(`client user ${member.id}`)
        expect(noteOf(byServer)).toBe(`server full ${member.id}`)
        expect(noteOf(byHook)).toBe(`hook full ${member.id}`)
    })

    // G82: the hook cannot tell which manager made the change
    test('an after hook gets the manager who changes or deletes a user', async () => {
        const user = await server.signIn({ role: 'member' })
        const request = (method: string, body: object) =>
            owner.fetch(`/api/auth/admin/users/${user.id}`, {
                method,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            })
        expect((await request('PATCH', { role: 'guest' })).status).toBe(200)
        expect(await callersOf(user.id)).toEqual([{ caller: owner.id }])
        // The delete gives the row the state `deleted`, so its hook is one more run for an update
        expect((await request('DELETE', {})).status).toBe(200)
        expect(await callersOf(user.id)).toEqual([{ caller: owner.id }, { caller: owner.id }])
    })

    test('a record that a hook makes for a user gives an entry of that user', async () => {
        await insert(member, 'widgets/tools', tool({ label_name: 'part' }))
        const made = (await rows(owner, 'widgets/parts')).find(row => row.title === 'From a tool')
        expect(await entriesOf(owner, String(made?.id))).toMatchObject([
            { verb: 'created', actor: member.id },
        ])
    })

    // The hooks of core run first, so the entry of the label would be lost
    test('a beforeCommit hook cannot write to a collection that core has in the log', async () => {
        const row = tool({ label_name: 'label' })
        await expect(insert(member, 'widgets/tools', row)).rejects.toMatchObject({
            code: 'server_error',
        })
        expect(await entriesOf(owner, row.id)).toEqual([])
    })
})
