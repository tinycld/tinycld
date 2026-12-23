import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: Client
let admin: Client
let member: Client
let other: Client
let guest: Client

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    other = await clients.signIn('member')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const shared = () => ({ id: newId(), name: 'Urgent', color: 'red', scope: 'shared', user: null })
const personal = (user: Client) => ({
    id: newId(),
    name: 'Mine',
    color: 'teal',
    scope: 'personal',
    user: user.id,
})
const assignment = (label: string, user: Client) => ({
    id: newId(),
    label,
    user: user.id,
    collection: 'widgets/widgets',
    record_id: newId(),
})
const access = (user: Client, pkg = 'widgets') => ({
    id: newId(),
    user: user.id,
    pkg,
    access: 'readonly',
})

const ids = async (client: Client, name: string) => (await rows(client, name)).map(row => row.id)

describe('labels', () => {
    test('an owner and an admin create, read, change and delete a shared label', async () => {
        for (const client of [owner, admin]) {
            const label = await insert(client, 'labels', shared())
            const change = { name: 'Later', color: 'blue' }
            await update(client, 'labels', label.id, change)
            expect(await rows(client, 'labels')).toContainEqual(
                expect.objectContaining({ ...label, ...change })
            )
            await remove(client, 'labels', label.id)
            expect(await ids(client, 'labels')).not.toContain(label.id)
        }
    })

    test('a member reads a shared label and writes none', async () => {
        const label = await insert(owner, 'labels', shared())
        expect(await ids(member, 'labels')).toContain(label.id)
        await expect(insert(member, 'labels', shared())).rejects.toMatchObject(denied)
        await expect(update(member, 'labels', label.id, { name: 'No' })).rejects.toMatchObject(
            denied
        )
        await expect(remove(member, 'labels', label.id)).rejects.toMatchObject(denied)
    })

    test('each role but guest creates, reads, changes and deletes its own label', async () => {
        for (const client of [owner, admin, member]) {
            const label = await insert(client, 'labels', personal(client))
            await update(client, 'labels', label.id, { color: 'blue' })
            expect(await rows(client, 'labels')).toContainEqual(
                expect.objectContaining({ ...label, color: 'blue' })
            )
            await remove(client, 'labels', label.id)
            expect(await ids(client, 'labels')).not.toContain(label.id)
        }
    })

    test('nobody reads or changes the personal label of another user', async () => {
        const label = await insert(member, 'labels', personal(member))
        for (const client of [owner, admin, other, guest]) {
            expect(await ids(client, 'labels')).not.toContain(label.id)
            await expect(update(client, 'labels', label.id, { name: 'No' })).rejects.toMatchObject(
                unseen
            )
            await expect(remove(client, 'labels', label.id)).rejects.toMatchObject(unseen)
        }
    })

    test('a guest reads and writes no label', async () => {
        const label = await insert(owner, 'labels', shared())
        expect(await rows(guest, 'labels')).toEqual([])
        for (const row of [shared(), personal(guest)]) {
            await expect(insert(guest, 'labels', row)).rejects.toMatchObject(denied)
        }
        await expect(update(guest, 'labels', label.id, { name: 'No' })).rejects.toMatchObject(
            unseen
        )
        await expect(remove(guest, 'labels', label.id)).rejects.toMatchObject(unseen)
    })

    test('the scope and the user agree', async () => {
        for (const row of [
            { ...shared(), user: admin.id },
            { ...personal(admin), user: null },
            personal(member),
        ]) {
            await expect(insert(admin, 'labels', row)).rejects.toMatchObject(denied)
        }
        const label = await insert(admin, 'labels', shared())
        await expect(update(admin, 'labels', label.id, { user: admin.id })).rejects.toMatchObject(
            denied
        )
        const own = await insert(member, 'labels', personal(member))
        const changes: Row[] = [
            { user: null },
            { user: other.id },
            { scope: 'shared' },
            { scope: 'shared', user: null },
        ]
        for (const change of changes) {
            await expect(update(member, 'labels', own.id, change)).rejects.toMatchObject(denied)
        }
    })

    test('no empty name or color', async () => {
        const label = await insert(owner, 'labels', shared())
        for (const empty of [{ name: '' }, { color: '' }] as Row[]) {
            await expect(insert(owner, 'labels', { ...shared(), ...empty })).rejects.toMatchObject(
                denied
            )
            await expect(update(owner, 'labels', label.id, empty)).rejects.toMatchObject(denied)
        }
    })
})

describe('label_assignments', () => {
    let label: string

    beforeAll(async () => {
        label = (await insert(owner, 'labels', shared())).id
    })

    test('each role but guest assigns a shared label and its own, and removes them', async () => {
        for (const client of [owner, admin, member]) {
            const own = await insert(client, 'labels', personal(client))
            for (const id of [label, own.id]) {
                const row = await insert(client, 'label_assignments', assignment(id, client))
                const record_id = newId()
                await update(client, 'label_assignments', row.id, { record_id })
                expect(await rows(client, 'label_assignments')).toContainEqual(
                    expect.objectContaining({ ...row, record_id })
                )
                await remove(client, 'label_assignments', row.id)
                expect(await ids(client, 'label_assignments')).not.toContain(row.id)
            }
        }
    })

    test('a guest assigns no label', async () => {
        await expect(
            insert(guest, 'label_assignments', assignment(label, guest))
        ).rejects.toMatchObject(denied)
    })

    test('nobody assigns the personal label of another user', async () => {
        const own = await insert(member, 'labels', personal(member))
        for (const client of [owner, admin, other]) {
            await expect(
                insert(client, 'label_assignments', assignment(own.id, client))
            ).rejects.toMatchObject(denied)
            const row = await insert(client, 'label_assignments', assignment(label, client))
            await expect(
                update(client, 'label_assignments', row.id, { label: own.id })
            ).rejects.toMatchObject(denied)
        }
    })

    test('nobody makes an assignment for another user, or gives one away', async () => {
        await expect(
            insert(admin, 'label_assignments', assignment(label, member))
        ).rejects.toMatchObject(denied)
        const row = await insert(member, 'label_assignments', assignment(label, member))
        await expect(
            update(member, 'label_assignments', row.id, { user: other.id })
        ).rejects.toMatchObject(denied)
    })

    test('nobody reads or changes the assignment of another user', async () => {
        const row = await insert(member, 'label_assignments', assignment(label, member))
        for (const client of [owner, admin, other, guest]) {
            expect(await ids(client, 'label_assignments')).not.toContain(row.id)
            await expect(
                update(client, 'label_assignments', row.id, { record_id: newId() })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, 'label_assignments', row.id)).rejects.toMatchObject(unseen)
        }
    })

    test('one assignment of a label for each user and record', async () => {
        const row = await insert(member, 'label_assignments', assignment(label, member))
        await expect(
            insert(member, 'label_assignments', { ...row, id: newId() })
        ).rejects.toMatchObject(taken)
        for (const difference of [{ collection: 'widgets/parts' }, { record_id: newId() }]) {
            await insert(member, 'label_assignments', { ...row, id: newId(), ...difference })
        }
        await insert(other, 'label_assignments', { ...row, id: newId(), user: other.id })
    })

    test('no empty collection or record', async () => {
        const row = await insert(member, 'label_assignments', assignment(label, member))
        for (const empty of [{ collection: '' }, { record_id: '' }] as Row[]) {
            await expect(
                insert(member, 'label_assignments', { ...assignment(label, member), ...empty })
            ).rejects.toMatchObject(denied)
            await expect(update(member, 'label_assignments', row.id, empty)).rejects.toMatchObject(
                denied
            )
        }
    })

    test('the delete of a label removes its assignments', async () => {
        const gone = await insert(owner, 'labels', shared())
        const row = await insert(member, 'label_assignments', assignment(gone.id, member))
        await remove(owner, 'labels', gone.id)
        expect(await ids(member, 'label_assignments')).not.toContain(row.id)
    })
})

describe('org_pkg_access', () => {
    test('an owner and an admin create, read, change and delete', async () => {
        for (const client of [owner, admin]) {
            const row = await insert(client, 'org_pkg_access', access(guest, 'managed'))
            expect(await rows(client, 'org_pkg_access')).toContainEqual(
                expect.objectContaining(row)
            )
            await update(client, 'org_pkg_access', row.id, { access: 'none' })
            await remove(client, 'org_pkg_access', row.id)
            expect(await ids(client, 'org_pkg_access')).not.toContain(row.id)
        }
    })

    test('a member and a guest read only their own rows and write none', async () => {
        for (const client of [member, guest]) {
            const own = await insert(owner, 'org_pkg_access', access(client))
            const foreign = await insert(
                owner,
                'org_pkg_access',
                access(client === guest ? other : admin)
            )
            expect(await rows(client, 'org_pkg_access')).toEqual([expect.objectContaining(own)])
            await expect(
                insert(client, 'org_pkg_access', access(client, 'more'))
            ).rejects.toMatchObject(denied)
            for (const change of [{ access: 'full' }, { user: owner.id }] as Row[]) {
                await expect(
                    update(client, 'org_pkg_access', own.id, change)
                ).rejects.toMatchObject(denied)
                await expect(
                    update(client, 'org_pkg_access', foreign.id, change)
                ).rejects.toMatchObject(unseen)
            }
            await expect(remove(client, 'org_pkg_access', own.id)).rejects.toMatchObject(denied)
            await expect(remove(client, 'org_pkg_access', foreign.id)).rejects.toMatchObject(unseen)
        }
    })

    test('one row for each user and package', async () => {
        const row = await insert(owner, 'org_pkg_access', access(owner, 'unique'))
        await expect(
            insert(admin, 'org_pkg_access', { ...row, id: newId() })
        ).rejects.toMatchObject(taken)
        await insert(admin, 'org_pkg_access', access(owner, 'second'))
    })

    test('no empty package', async () => {
        const row = await insert(owner, 'org_pkg_access', access(admin, 'named'))
        await expect(insert(owner, 'org_pkg_access', access(admin, ''))).rejects.toMatchObject(
            denied
        )
        await expect(update(owner, 'org_pkg_access', row.id, { pkg: '' })).rejects.toMatchObject(
            denied
        )
    })
})

// No client writes these collections, so a copy of the app seeds the rows that the tests read
describe('the collections that only the server writes', () => {
    const entry = {
        id: newId(),
        verb: 'created',
        resource_type: 'widgets',
        resource_id: 'w1',
        resource_label: 'A widget',
        created: 1,
    }
    const lead = { id: newId(), email: 'lead@example.test', source: 'banner_link', created: 1 }
    const seed = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    await ctx.put('core/audit_logs', ${JSON.stringify(entry)})
    await ctx.put('core/demo_leads', ${JSON.stringify(lead)})
})
`
    let app: ScratchApp
    let seeded: TestServer
    let seededClients: ReturnType<typeof testClients>
    let managers: Client[]
    let others: Client[]

    beforeAll(async () => {
        app = makeScratchApp({})
        addPage(app)
        writeFileSync(join(app.dir, 'packages/core/seed.ts'), seed)
        seeded = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
        seededClients = testClients(seeded)
        managers = [await seededClients.signIn('owner'), await seededClients.signIn('admin')]
        others = [await seededClients.signIn('member'), await seededClients.signIn('guest')]
    }, 60_000)

    afterAll(async () => {
        seededClients?.close()
        await seeded?.stop()
        app?.remove()
    })

    test('only an owner and an admin read the audit log', async () => {
        for (const client of managers) {
            expect(await rows(client, 'audit_logs')).toEqual([expect.objectContaining(entry)])
        }
        for (const client of others) expect(await rows(client, 'audit_logs')).toEqual([])
    })

    test('no client writes the audit log', async () => {
        for (const client of [...managers, ...others]) {
            await expect(
                insert(client, 'audit_logs', { ...entry, id: newId() })
            ).rejects.toMatchObject(denied)
            const refusal = managers.includes(client) ? denied : unseen
            await expect(
                update(client, 'audit_logs', entry.id, { verb: 'deleted' })
            ).rejects.toMatchObject(refusal)
            await expect(remove(client, 'audit_logs', entry.id)).rejects.toMatchObject(refusal)
        }
    })

    test('no client reads or writes a demo lead', async () => {
        for (const client of [...managers, ...others]) {
            expect(await rows(client, 'demo_leads')).toEqual([])
            await expect(
                insert(client, 'demo_leads', { ...lead, id: newId() })
            ).rejects.toMatchObject(denied)
            await expect(
                update(client, 'demo_leads', lead.id, { reason: 'No' })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, 'demo_leads', lead.id)).rejects.toMatchObject(unseen)
        }
    })
})
