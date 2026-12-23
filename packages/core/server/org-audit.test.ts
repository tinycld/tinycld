import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    connectAs,
    startCoreServer,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

/** The entries of a record, the oldest first. */
async function entriesOf(manager: Client, record: string) {
    const all = await rows(manager, 'core/audit_logs')
    return all
        .filter(entry => entry.resource_id === record)
        .sort((a, b) => Number(a.created) - Number(b.created))
}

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
        const label = await insert(owner, 'core/labels', shared())
        const group = { id: newId(), name: 'Designers', description: '' }
        const cases: [Client, string, Row & { id: string }, string | null][] = [
            [owner, 'core/labels', { ...shared(), name: 'Later' }, 'Later'],
            [owner, 'core/settings', setting('widgets', 'theme'), 'widgets:theme'],
            [owner, 'user_groups', group, 'Designers'],
            [owner, 'group_members', { id: newId(), group_id: group.id, user: member.id }, null],
            [
                owner,
                'core/org_pkg_access',
                { id: newId(), user: member.id, pkg: 'widgets', access: 'none' },
                null,
            ],
            [
                member,
                'core/label_assignments',
                {
                    id: newId(),
                    label: label.id,
                    user: member.id,
                    collection: 'widgets/parts',
                    record_id: newId(),
                },
                null,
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

    test('the delete of a label gives an entry for each assignment that goes with it', async () => {
        const label = await insert(owner, 'core/labels', shared())
        const values = {
            label: label.id,
            user: member.id,
            collection: 'widgets/parts',
            record_id: newId(),
        }
        const row = await insert(member, 'core/label_assignments', { id: newId(), ...values })
        await remove(owner, 'core/labels', label.id)
        expect((await entriesOf(owner, row.id)).at(-1)).toMatchObject({
            actor: owner.id,
            verb: 'deleted',
            snapshot: values,
        })
    })

    test('a setting whose app or name tells of a secret does not show its value', async () => {
        for (const [app, name] of [
            ['widgets', 'API_Token'],
            ['widgets', 'smtp_password'],
            ['Secrets', 'one'],
        ] as const) {
            const row = await insert(owner, 'core/settings', setting(app, name))
            await update(owner, 'core/settings', row.id, { value: 'two' })
            expect((await entriesOf(owner, row.id)).at(-1)?.changes).toEqual({
                value: { before: '[redacted]', after: '[redacted]', redacted: true },
            })
        }
    })

    test('a rename to or from a secret name does not show the value', async () => {
        for (const [before, after] of [
            ['renamed_token', 'plain'],
            ['also_plain', 'new_token'],
        ] as const) {
            const row = await insert(owner, 'core/settings', setting('widgets', before))
            await update(owner, 'core/settings', row.id, { name: after, value: 'two' })
            expect((await entriesOf(owner, row.id)).at(-1)?.changes).toEqual({
                name: { before, after },
                value: { before: '[redacted]', after: '[redacted]', redacted: true },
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
            expect((await entriesOf(owner, label.id)).at(-1)).toMatchObject({
                verb: 'updated',
                resource_label: 'Renamed',
                changes: { name: { before: 'Urgent', after: 'Renamed' } },
            })
        }
    })
})

const SCHEMA = `
import { and, collection, defineSchema, eq, json, relation, text, user } from '@ferrobase/client/schema'
const own = row => eq(row.owner, user.id)
export default defineSchema({
    parts: collection({
        fields: { title: text({ required: true }), token: text(), tags: json(), owner: relation('users') },
        rules: { read: () => and(), create: own, update: own, delete: own },
    }),
    tools: collection({
        fields: { name: text(), title: text(), address: text(), label_name: text(), restock: text(), actor: relation('users') },
        rules: { read: () => and(), create: () => and(), update: () => and() },
    }),
})
`

const SERVER = `
import { hooks, rpc } from 'ferrobase:server'
import { auditCollection, auditEvent } from './audit'

hooks.beforeCommit('widgets/tools', async ({ changes, db }) => {
    for (const { record } of changes) {
        if (record?.label_name === 'part') await db.create('widgets/parts', { title: 'From a tool' })
        if (record?.label_name === 'label') {
            await db.create('core/labels', { name: 'x', color: 'red', scope: 'shared' })
        }
    }
})
auditCollection({ hooks }, 'widgets/parts', { label: 'title', redact: ['token'] })
auditCollection({ hooks }, 'widgets/tools', { redact: ['name'] })

rpc.define('widgets.make', async ({ id }, ctx) => {
    // Full authority: no rule permits a part with no owner
    await ctx.admin.db.create('widgets/parts', { id, title: 'Made' })
})
hooks.after('widgets/tools', 'create', async ({ record, db }) => {
    const { restock: id, actor } = record
    if (id === null) return
    const writer = actor === null ? db : db.as({ id: actor, role: 'member' })
    await writer.create('widgets/parts', { id, title: 'Restocked', owner: actor })
    await auditEvent(db, {
        verb: 'restocked', resourceType: 'widgets/parts', resourceId: id, label: 'Bolt', actor, metadata: { from: 'depot' },
    })
})
`

// A feature cannot import a file of core before G25 closes. Until then `widgets` gets a copy of the modules.
function auditModules(): Record<string, string> {
    const read = (path: string) => readFileSync(resolve(import.meta.dirname, path), 'utf8')
    return {
        'server/audit/index.ts': read('audit/index.ts').replace(
            '@tinycld/core/server/internal/audit/diff',
            './diff'
        ),
        'server/audit/diff.ts': read('internal/audit/diff.ts'),
    }
}

describe('the collections of a feature package', () => {
    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: Client
    let member: Client

    beforeAll(async () => {
        app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER, ...auditModules() })
        addPage(app)
        app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
        server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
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
        const log = await entriesOf(owner, id)
        const entry = { actor: member.id, resource_type: 'widgets/parts', resource_id: id }
        expect(log).toEqual([
            expect.objectContaining({
                ...entry,
                verb: 'created',
                resource_label: 'Bolt',
                changes: null,
                snapshot: null,
            }),
            expect.objectContaining({
                ...entry,
                verb: 'updated',
                resource_label: 'Nut',
                changes: {
                    title: { before: 'Bolt', after: 'Nut' },
                    token: { before: '[redacted]', after: '[redacted]', redacted: true },
                    tags: { before: ['a,b'], after: ['a', 'b'] },
                },
                snapshot: null,
            }),
            expect.objectContaining({
                ...entry,
                verb: 'deleted',
                resource_label: 'Nut',
                changes: null,
                snapshot: {
                    title: 'Nut',
                    token: '[redacted]',
                    tags: ['a', 'b'],
                    owner: member.id,
                },
            }),
        ])
        expect(JSON.stringify(log)).not.toContain('secret-')
    })

    test('a refused change and an update that changes nothing give no entry', async () => {
        const { id } = await insert(owner, 'widgets/parts', part(owner))
        await expect(update(member, 'widgets/parts', id, { title: 'x' })).rejects.toMatchObject(
            denied
        )
        await update(owner, 'widgets/parts', id, { title: 'Bolt' })
        expect(await entriesOf(owner, id)).toHaveLength(1)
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

    // Also a write through `db.as(user)`: the hook gets no user for it
    test('a write of an after hook gives an entry only through auditEvent', async () => {
        for (const actor of [null, member.id]) {
            const restock = newId()
            await insert(member, 'widgets/tools', tool({ restock, actor }))
            await vi.waitFor(async () => expect(await entriesOf(owner, restock)).not.toEqual([]))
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
