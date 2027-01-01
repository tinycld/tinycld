// A guest gets nothing from a group, and is in none. The access rules close at once (`schema/through-group.ts`), and
// `internal/org/guest-groups.ts` deletes the rows after the role change, refuses a new one, and sweeps what is left.
import { spawnSync } from 'node:child_process'
import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    type Client,
    insert,
    type Role,
    rows,
    type SignedInClient,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    app,
    connectAs,
    coreBinary,
    startCoreServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

const MANAGER = { email: 'admin@tinycld.org', password: 'AdminPass1234!' }
/** A role change closes the sockets of the person, and the client then waits before it connects again. */
const RECONNECT = { timeout: 10_000 }

const refused = {
    code: 'rejected',
    reason: 'guest_in_group',
    message: 'A guest cannot be in a group.',
}

async function adminOf({ url }: Pick<TestServer, 'url'>): Promise<Auth['admin']> {
    const auth = createAuth({ url, storage: memoryStorage(), plainStorage: memoryStorage() })
    await auth.signIn(MANAGER.email, MANAGER.password)
    await auth.reauth({ password: MANAGER.password })
    return auth.admin
}

const seat = (group_id: string, user: string) => ({ id: newId(), group_id, user })

/** The groups of `user`, as a manager reads them. */
const groupsOf = async (manager: Client, user: string) =>
    (await rows(manager, 'group_members')).filter(row => row.user === user).map(row => row.group_id)

async function makeGroup(manager: Client, ...members: string[]) {
    const group = { id: newId(), name: `Crew ${newId()}` }
    await insert(manager, 'user_groups', group)
    for (const user of members) await insert(manager, 'group_members', seat(group.id, user))
    return group.id
}

/** A report of `author` that the group has an editor share of. */
async function shareReport(author: Client, group: string) {
    const report = {
        id: newId(),
        owner: author.id,
        title: 'Sales',
        spec: { source: 'widgets.orders' },
    }
    await insert(author, 'core/reports', report)
    const share = { id: newId(), report: report.id, group_id: group, role: 'editor' }
    await insert(author, 'core/report_shares', share)
    return report.id
}

/** The ids of an open query, as they are now. */
async function live({ connection }: Client, address: string) {
    const found = new Set<unknown>()
    const add = (row: Row) => found.add(row.id)
    await new Promise<void>((resolve, reject) => {
        const end = connection.subscribe(
            address,
            { where: null },
            {
                onSnapshot(all) {
                    found.clear()
                    all.forEach(add)
                    resolve()
                },
                onDelta(changed, deletes) {
                    changed.forEach(add)
                    for (const id of deletes) found.delete(id)
                },
                onInsert: add,
                onUpdate: add,
                onDelete: id => found.delete(id),
                onError: reject,
            }
        )
        onTestFinished(() => end())
    })
    return found
}

const auditOf = async (manager: Client, resource: string) =>
    (await rows(manager, 'core/audit_logs')).filter(
        row => row.resource_id === resource && row.verb === 'deleted'
    )

describe('on the server of core', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'tinycld-guest-groups-'))
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient
    let admin: Auth['admin']

    beforeAll(async () => {
        vi.stubEnv('TMPDIR', temporary)
        server = await startCoreServer().finally(() => vi.unstubAllEnvs())
        clients = testClients(server)
        owner = await clients.signIn('owner')
        admin = await adminOf(server)
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
        rmSync(temporary, { recursive: true, force: true })
    })

    /** A change of the account by the member screen, with the hooks after it. */
    async function change(user: string, patch: { role?: string; disabled?: boolean }) {
        await admin.update(user, patch)
        await server.hooks.settled()
    }

    /** A user of `role` who is in one new group. */
    async function inAGroup(role: Role = 'member') {
        const user = await server.signIn({ role })
        const group = await makeGroup(owner, user.id)
        return { user: user.id, group }
    }

    test('a member who becomes a guest loses the report that a group shares', async () => {
        const author = await clients.signIn('member')
        const user = await server.signIn({ role: 'member' })
        const person = { id: user.id, connection: await connectAs(server, user) }
        onTestFinished(() => person.connection.close())
        const group = await makeGroup(owner)
        const membership = seat(group, user.id)
        await insert(owner, 'group_members', membership)
        const report = await shareReport(author, group)
        await update(person, 'core/reports', report, { title: 'By the member' })
        const ofPerson = await live(person, 'core/reports')
        const ofOwner = await live(owner, 'group_members')
        expect(ofPerson).toContain(report)
        expect(ofOwner).toContain(membership.id)

        await change(user.id, { role: 'guest' })

        // The same open query, with no new subscription
        await vi.waitFor(() => expect(ofPerson).not.toContain(report), RECONNECT)
        await expect(
            update(person, 'core/reports', report, { title: 'By the guest' })
        ).rejects.toMatchObject(unseen)
        expect(await rows(person, 'core/reports')).toEqual([])
        expect(await rows(person, 'core/report_shares')).toEqual([])
        expect(await groupsOf(owner, user.id)).toEqual([])
        await untilPasses(() => expect(ofOwner).not.toContain(membership.id))
    })

    // No hook learns who changed the role, so the entry names no person
    test('the audit log has one entry for each removed membership', async () => {
        const user = await server.signIn({ role: 'member' })
        const groups = [await makeGroup(owner), await makeGroup(owner)]
        const seats = groups.map(group => seat(group, user.id))
        for (const row of seats) await insert(owner, 'group_members', row)
        await change(user.id, { role: 'guest' })

        for (const row of seats) {
            expect(await auditOf(owner, row.id)).toMatchObject([
                {
                    resource_type: 'group_members',
                    actor: null,
                    metadata: { reason: 'guest' },
                    snapshot: { group_id: row.group_id, user: user.id },
                },
            ])
        }
    })

    test('a person in more groups than one write takes leaves each one', async () => {
        const user = await server.signIn({ role: 'member' })
        const groups = Array.from({ length: 130 }, () => newId())
        const add = (collection: string, row: Row) => ({
            op: 'insert' as const,
            collection,
            row,
        })
        await owner.connection.write(
            groups.map(id => add('user_groups', { id, name: `Crew ${id}` }))
        )
        await owner.connection.write(groups.map(id => add('group_members', seat(id, user.id))))

        await change(user.id, { role: 'guest' })

        expect(await groupsOf(owner, user.id)).toEqual([])
    })

    // A disable is not a demotion
    test('a disabled member keeps the group, also after the enable', async () => {
        const { user, group } = await inAGroup()
        await change(user, { disabled: true })
        expect(await groupsOf(owner, user)).toEqual([group])
        await change(user, { disabled: false })
        expect(await groupsOf(owner, user)).toEqual([group])
    })

    test('a disabled member who becomes a guest has no group after the enable', async () => {
        const { user } = await inAGroup()
        await change(user, { disabled: true })
        await change(user, { role: 'guest' })
        expect(await groupsOf(owner, user)).toEqual([])
        await change(user, { disabled: false })
        expect(await groupsOf(owner, user)).toEqual([])
    })

    test('no old membership comes back to a disabled person who is a member again', async () => {
        const { user } = await inAGroup()
        await change(user, { disabled: true })
        await change(user, { role: 'guest' })
        await change(user, { role: 'member' })
        await change(user, { disabled: false })
        expect(await groupsOf(owner, user)).toEqual([])
    })

    test('no old membership comes back to a guest who is a member again at once', async () => {
        const { user } = await inAGroup()
        await admin.update(user, { role: 'guest' })
        await change(user, { role: 'member' })
        expect(await groupsOf(owner, user)).toEqual([])
    })

    test('a member who becomes an admin and a member again keeps the group', async () => {
        const { user, group } = await inAGroup()
        await change(user, { role: 'admin' })
        expect(await groupsOf(owner, user)).toEqual([group])
        await change(user, { role: 'member' })
        expect(await groupsOf(owner, user)).toEqual([group])
    })

    test('`ferrobase auth set-role` with the server running takes the groups away', async () => {
        const { user } = await inAGroup()
        const [path = ''] = globSync('*/db/data.sqlite', { cwd: temporary })
        const data = dirname(dirname(join(temporary, path)))
        const args = ['auth', 'set-role', '--data', data, '--user', user, '--role', 'guest']
        const { status, stderr } = spawnSync(coreBinary(), args, { encoding: 'utf8' })
        expect(status, stderr).toBe(0)
        await server.hooks.settled()
        expect(await groupsOf(owner, user)).toEqual([])
    })

    test('a manager cannot add a guest, also not in place of a member', async () => {
        const guest = await server.signIn({ role: 'guest' })
        const member = await server.signIn({ role: 'member' })
        const group = await makeGroup(owner)
        await expect(insert(owner, 'group_members', seat(group, guest.id))).rejects.toMatchObject(
            refused
        )
        const membership = seat(group, member.id)
        await insert(owner, 'group_members', membership)
        await expect(
            update(owner, 'group_members', membership.id, { user: guest.id })
        ).rejects.toMatchObject(refused)
        expect(await groupsOf(owner, guest.id)).toEqual([])
        expect(await groupsOf(owner, member.id)).toEqual([group])
    })

    test('one write with a guest in it stores nothing', async () => {
        const guest = await server.signIn({ role: 'guest' })
        const member = await server.signIn({ role: 'member' })
        const group = { id: newId(), name: `Crew ${newId()}` }
        const add = (collection: string, row: Row) => ({
            op: 'insert' as const,
            collection,
            row,
        })
        await expect(
            owner.connection.write([
                add('user_groups', group),
                add('group_members', seat(group.id, member.id)),
                add('group_members', seat(group.id, guest.id)),
            ])
        ).rejects.toMatchObject(refused)
        expect((await rows(owner, 'user_groups')).map(row => row.id)).not.toContain(group.id)
        expect(await groupsOf(owner, member.id)).toEqual([])
    })

    test('one write adds 100 members', async () => {
        const users: string[] = []
        for (let index = 0; index < 100; index++) {
            users.push((await server.signIn({ role: 'member' })).id)
        }
        // G105: the hooks of the new users end before the write
        await server.hooks.settled()
        const group = await makeGroup(owner)
        await owner.connection.write(
            users.map(user => ({
                op: 'insert' as const,
                collection: 'group_members',
                row: seat(group, user),
            }))
        )
        const written = (await rows(owner, 'group_members')).filter(row => row.group_id === group)
        expect(written).toHaveLength(users.length)
    })

    test('an add and a demotion at the same time leave no membership of a guest', async () => {
        const group = await makeGroup(owner)
        for (let round = 0; round < 6; round++) {
            const { id } = await server.signIn({ role: 'member' })
            const add = () => insert(owner, 'group_members', seat(group, id))
            const demote = () => admin.update(id, { role: 'guest' })
            const [first, second] = round % 2 === 0 ? [add, demote] : [demote, add]
            await Promise.allSettled([first(), second()])
            await server.hooks.settled()
            expect(await groupsOf(owner, id), `round ${round}`).toEqual([])
        }
    })
})

// The direct CLI loads no server code, so only the next sweep of a server removes the row. A person who is a member again
// before it keeps the group: the person with the data directory did both changes.
test('`ferrobase auth set-role` with no server leaves the row for the sweep', () => {
    const data = mkdtempSync(join(tmpdir(), 'tinycld-guest-groups-cli-'))
    onTestFinished(() => rmSync(data, { recursive: true, force: true }))
    const ferrobase = (...args: string[]) => {
        const { status, stderr } = spawnSync(
            coreBinary(),
            [...args, '--app', app, '--data', data],
            {
                encoding: 'utf8',
                env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1' },
            }
        )
        expect(status, stderr).toBe(0)
    }
    ferrobase('seed', '--env', 'test')
    const database = new DatabaseSync(join(data, 'db/data.sqlite'))
    onTestFinished(() => database.close())
    const found = database.prepare("SELECT id FROM users WHERE role = 'member' LIMIT 1").get()
    const user = String(found?.id)
    const group = newId()
    // With no server, only SQL can make the group and its member
    database.prepare('INSERT INTO user_groups (id, name) VALUES (?, ?)').run(group, 'Crew')
    database
        .prepare('INSERT INTO group_members (id, group_id, user) VALUES (?, ?, ?)')
        .run(newId(), group, user)
    const count = () =>
        database.prepare('SELECT count(*) AS n FROM group_members WHERE user = ?').get(user)?.n

    for (const role of ['guest', 'member']) {
        ferrobase('auth', 'set-role', '--user', user, '--role', role)
        expect(count()).toBe(1)
    }
})

// A raw write runs no hook, so it stands for each role change whose hook is lost
describe('a role change that runs no hook', () => {
    const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    capabilities: { sql: true },
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`
    const SERVER = `
import { hooks, newId, reject, routes } from 'ferrobase:server'

// It makes an attempt of core fail
hooks.before('group_members', 'delete', async ({ record, db }) => {
    const group = await db.get('user_groups', record.group_id)
    if (group?.description === 'locked') throw reject('locked', 'This group is locked.')
})

// \`newId()\` takes the time of the machine, and a test moves only the clock of the server
function idOfNow() {
    let id = newId().slice(10)
    for (let time = Date.now(), at = 0; at < 10; at++, time = Math.floor(time / 32)) {
        id = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[time % 32] + id
    }
    return id
}

const open = { public: true }
routes.post('/role', async (request, { admin: { db } }) => {
    const { id, role, isRaw } = await request.json()
    if (isRaw) await db.sql\`UPDATE users SET role = \${role} WHERE id = \${id}\`
    else await db.update('users', id, { role })
    return Response.json(null)
}, open)
// As the job for old entries of the audit log deletes them
routes.post('/forget', async (request, { admin: { db } }) => {
    const { id } = await request.json()
    const entries = await db.find('core/audit_logs', { where: { resource_id: { _eq: id } } })
    await db.batch(entries.map(entry => ({ delete: 'core/audit_logs', id: entry.id })))
    return Response.json(entries.length)
}, open)
routes.post('/add', async (request, { admin: { db } }) => {
    await db.create('group_members', { ...(await request.json()), id: idOfNow() })
    return Response.json(null)
}, open)
`
    let scratch: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        scratch = makeScratchApp({ 'manifest.ts': MANIFEST, 'server/index.ts': SERVER })
        addPage(scratch)
        server = await startServer({ app: scratch.dir, binary: scratch.binary, env: 'test' })
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
        scratch?.remove()
    })

    const post = (path: string, body: object) =>
        server.fetch(`/api/widgets/${path}`, { method: 'POST', body: JSON.stringify(body) })

    async function giveRole(id: string, role: string, isRaw: boolean) {
        const answer = await post('role', { id, role, isRaw })
        expect(answer.status, await answer.text()).toBe(200)
        await server.hooks.settled()
    }

    /** The sweep runs each 5 minutes. */
    async function sweep() {
        await server.clock.advance(5 * 60_000)
        await server.jobs.idle()
    }

    test('the group gives a guest nothing before the sweep, which then removes the row', async () => {
        const author = await clients.signIn('member')
        const user = await server.signIn({ role: 'member' })
        const group = await makeGroup(owner)
        const membership = seat(group, user.id)
        await insert(owner, 'group_members', membership)
        const stays = await server.signIn({ role: 'member' })
        await insert(owner, 'group_members', seat(group, stays.id))
        const report = await shareReport(author, group)
        // A second report with a share for the person, which the role does not take away
        const direct = {
            id: newId(),
            owner: author.id,
            title: 'Direct',
            spec: { source: 'widgets.orders' },
        }
        await insert(author, 'core/reports', direct)
        const directShare = { id: newId(), report: direct.id, user: user.id, role: 'editor' }
        await insert(author, 'core/report_shares', directShare)

        await giveRole(user.id, 'guest', true)

        const person = { id: user.id, connection: await connectAs(server, user) }
        onTestFinished(() => person.connection.close())
        const idsOf = async (address: string) => (await rows(person, address)).map(row => row.id)
        expect(await idsOf('core/reports')).toEqual([direct.id])
        expect(await idsOf('core/report_shares')).toEqual([directShare.id])
        await expect(
            update(person, 'core/reports', report, { title: 'By the guest' })
        ).rejects.toMatchObject(unseen)
        await update(person, 'core/reports', direct.id, { title: 'By the guest' })

        const found = await live(owner, 'group_members')
        await sweep()

        expect(await groupsOf(owner, user.id)).toEqual([])
        expect(await groupsOf(owner, stays.id)).toEqual([group])
        await untilPasses(() => expect(found).not.toContain(membership.id))
        expect(await auditOf(owner, membership.id)).toMatchObject([
            { resource_type: 'group_members', actor: null, metadata: { reason: 'guest' } },
        ])
    })

    test('a late attempt removes the groups of a guest, and only the old ones of a person who is a member again', async () => {
        const guest = await server.signIn({ role: 'member' })
        const again = await server.signIn({ role: 'member' })
        const before = await makeGroup(owner, guest.id, again.id)
        await update(owner, 'user_groups', before, { description: 'locked' })
        const { afterAttemptsFailed } = await server.hooks.settled()
        await giveRole(guest.id, 'guest', false)
        await giveRole(again.id, 'guest', false)
        expect(await server.hooks.settled()).toMatchObject({
            afterAttemptsFailed: afterAttemptsFailed + 2,
        })

        await giveRole(again.id, 'member', false)
        const later = await makeGroup(owner, again.id)
        // Server code writes this one, so the audit log has no entry of it
        const byServer = await makeGroup(owner)
        expect((await post('add', seat(byServer, again.id))).status).toBe(200)
        await update(owner, 'user_groups', before, { description: null })
        // The delay of the second attempt
        await server.clock.advance(10_000)
        await server.hooks.settled()

        expect(await groupsOf(owner, guest.id)).toEqual([])
        expect((await groupsOf(owner, again.id)).sort()).toEqual([later, byServer].sort())
    })

    // The clock of the browser is wrong: the time in the id is no proof when the audit log has an entry
    test('a late attempt removes an old membership whose id has a time of the future', async () => {
        const { id } = await server.signIn({ role: 'member' })
        const group = await makeGroup(owner)
        const membership = { ...seat(group, id), id: `7${newId().slice(1)}` }
        await insert(owner, 'group_members', membership)
        await update(owner, 'user_groups', group, { description: 'locked' })
        await giveRole(id, 'guest', false)
        await giveRole(id, 'member', false)
        await update(owner, 'user_groups', group, { description: null })
        await server.clock.advance(10_000)
        await server.hooks.settled()
        expect(await groupsOf(owner, id)).toEqual([])
    })

    // No id of server code has a time of the future, so a client wrote this row, and its entry is gone
    test('also when the job for old entries deleted the entry of that membership', async () => {
        const { id } = await server.signIn({ role: 'member' })
        const group = await makeGroup(owner)
        const membership = { ...seat(group, id), id: `7${newId().slice(1)}` }
        await insert(owner, 'group_members', membership)
        const forgotten = await post('forget', { id: membership.id })
        expect(await forgotten.json()).toBe(1)
        await update(owner, 'user_groups', group, { description: 'locked' })
        await giveRole(id, 'guest', false)
        await giveRole(id, 'member', false)
        await update(owner, 'user_groups', group, { description: null })
        await server.clock.advance(10_000)
        await server.hooks.settled()
        expect(await groupsOf(owner, id)).toEqual([])
    })

    test('a late attempt keeps a new membership whose id has a time of the future', async () => {
        const { id } = await server.signIn({ role: 'member' })
        const before = await makeGroup(owner, id)
        await update(owner, 'user_groups', before, { description: 'locked' })
        await giveRole(id, 'guest', false)
        await giveRole(id, 'member', false)
        // The entry of the new row is later than the role change, by the clock of the server
        await server.clock.advance(1_000)
        const later = await makeGroup(owner)
        await insert(owner, 'group_members', { ...seat(later, id), id: `7${newId().slice(1)}` })
        await update(owner, 'user_groups', before, { description: null })
        await server.clock.advance(10_000)
        await server.hooks.settled()
        expect(await groupsOf(owner, id)).toEqual([later])
    })

    test('a late attempt goes on after the parts that the first one deleted', async () => {
        const { id } = await server.signIn({ role: 'member' })
        const groups = Array.from({ length: 201 }, () => ({ id: newId(), name: newId() }))
        // The memberships go in the order of their ids, so the locked one is alone in the third part
        const locked = groups.at(-1)?.id ?? expect.fail('no group')
        await owner.connection.write(
            groups.map(row => ({ op: 'insert' as const, collection: 'user_groups', row }))
        )
        const seats = groups.map(group => seat(group.id, id)).sort((a, b) => (a.id < b.id ? -1 : 1))
        for (const part of [seats.slice(0, 100), seats.slice(100)]) {
            await owner.connection.write(
                part.map(row => ({ op: 'insert' as const, collection: 'group_members', row }))
            )
        }
        await update(owner, 'user_groups', locked, { description: 'locked' })
        await giveRole(id, 'guest', false)
        expect(await groupsOf(owner, id)).toEqual([locked])

        await update(owner, 'user_groups', locked, { description: null })
        await server.clock.advance(10_000)
        await server.hooks.settled()
        expect(await groupsOf(owner, id)).toEqual([])
    })

    test('a role by a record write of server code takes the groups away at once', async () => {
        const { id } = await server.signIn({ role: 'member' })
        await makeGroup(owner, id)
        await giveRole(id, 'guest', false)
        expect(await groupsOf(owner, id)).toEqual([])
    })

    test('a write with full authority cannot add a guest', async () => {
        const guest = await server.signIn({ role: 'guest' })
        const member = await server.signIn({ role: 'member' })
        const group = await makeGroup(owner)
        expect((await post('add', seat(group, guest.id))).status).toBeGreaterThanOrEqual(400)
        expect(await groupsOf(owner, guest.id)).toEqual([])
        // The route itself works, so the refusal above is the one of the guest
        expect((await post('add', seat(group, member.id))).status).toBe(200)
        expect(await groupsOf(owner, member.id)).toEqual([group])
    })
})
