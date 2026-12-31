// The delete of a group with many members. The hooks of the audit log share 100 ms in one write, so one write cannot do it.
import { appendFileSync, globSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    denied,
    insert,
    type SignedInClient,
    testClients,
    unseen,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { addUserFunctions, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, relation } from '@ferrobase/client/schema'
export default defineSchema({
    // It keeps its group from the delete
    boards: collection({
        fields: { group_id: relation('user_groups', { required: true, onDelete: 'restrict' }) },
        rules: { read: () => and(), create: () => and() },
    }),
})
`

const PROBE = `
import { rpc } from 'ferrobase:server'
import { deleteGroupInParts } from '@tinycld/core/server/internal/org/delete-group'

// A call with no time left: it stops after one part
rpc.define('core.probeDeletePart', ({ groupId }, ctx) => deleteGroupInParts(ctx, groupId, 0))

// As \`probeDeletePart\`, but one more share of the report comes after the first read of the shares
rpc.define('core.probeLateShare', ({ groupId, report, share }, ctx) => {
    const { db } = ctx.admin
    let isAdded = false
    const addShare = async () => {
        if (isAdded) return
        isAdded = true
        await db.create('core/report_shares', { id: share, report, group_id: groupId, role: 'viewer' })
    }
    const late = {
        find: async (...args) => {
            const rows = await db.find(...args)
            await addShare()
            return rows
        },
        transaction: async run => {
            await addShare()
            return db.transaction(run)
        },
    }
    return deleteGroupInParts({ db: ctx.db, admin: { ...ctx.admin, db: late } }, groupId, 0)
})
`

// The server keeps its database here
const temporary = mkdtempSync(join(tmpdir(), 'tinycld-group-delete-'))

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    vi.stubEnv('TMPDIR', temporary)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    vi.unstubAllEnvs()
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    rmSync(temporary, { recursive: true, force: true })
})

function openDatabase() {
    const [path = ''] = globSync('*/db/data.sqlite', { cwd: temporary })
    const database = new DatabaseSync(join(temporary, path), { timeout: 5_000 })
    onTestFinished(() => database.close())
    return database
}

/** Runs `add` for each of `count` rows, in one transaction. The server would need a write for each 200 of them. */
function addRows(database: DatabaseSync, count: number, add: (index: number) => string) {
    database.exec('BEGIN')
    const ids = Array.from({ length: count }, (_, index) => add(index))
    database.exec('COMMIT')
    return ids
}

/** A group with `count` new persons in it. */
async function makeGroup(count: number, name = `Crew ${newId()}`) {
    const group = await insert(owner, 'user_groups', { id: newId(), name, description: '' })
    const database = openDatabase()
    // Only the auth of the server adds users
    addUserFunctions(database)
    database.prepare('CREATE TEMP TABLE copy AS SELECT * FROM users WHERE id = ?').run(owner.id)
    database.exec("UPDATE copy SET email = NULL, username = NULL, role = 'member'")
    const change = database.prepare('UPDATE copy SET id = @id, name = @name')
    const addUser = database.prepare('INSERT INTO users SELECT * FROM copy')
    const addMember = database.prepare(
        'INSERT INTO group_members (id, group_id, user) VALUES (@id, @group, @user)'
    )
    const members = addRows(database, count, index => {
        const [id, user] = [newId(), newId()]
        change.run({ id: user, name: `Person ${index}` })
        addUser.run()
        addMember.run({ id, group: group.id, user })
        return id
    })
    return { ...group, members }
}

const countOf = (sql: string, ...values: string[]) =>
    Number(
        openDatabase()
            .prepare(sql)
            .get(...values)?.count
    )

const isStored = (groupId: string) =>
    countOf('SELECT count(*) AS count FROM user_groups WHERE id = ?', groupId) === 1

const membersLeft = (groupId: string) =>
    countOf('SELECT count(*) AS count FROM group_members WHERE group_id = ?', groupId)

/** The records of this type that the log says were deleted, by `actor`. One that has two entries is there two times. */
const deletedBy = (actor: Client, type: string) =>
    openDatabase()
        .prepare(
            `SELECT resource_id AS id, resource_label AS label FROM core_audit_logs
            WHERE verb = 'deleted' AND actor = ? AND resource_type = ?`
        )
        .all(actor.id, type)
        .map(({ id, label }) => ({ id: String(id), label: String(label) }))

function expectEntries(actor: Client, { id, members }: { id: string; members: string[] }) {
    const ofGroup = deletedBy(actor, 'user_groups').filter(entry => entry.id === id)
    expect(ofGroup).toHaveLength(1)
    const known = new Set(members)
    const ofMembers = deletedBy(actor, 'group_members').filter(entry => known.has(entry.id))
    expect(ofMembers.map(entry => entry.id).sort()).toEqual(members.toSorted())
}

/** Shares `count` new reports of `author` with the group. */
function shareReports(count: number, author: Client, groupId: string) {
    const database = openDatabase()
    const addReport = database.prepare(
        "INSERT INTO core_reports (id, owner, title, spec) VALUES (@id, @owner, 'Sales', '{}')"
    )
    const addShare = database.prepare(
        "INSERT INTO core_report_shares (id, report, group_id, role) VALUES (@id, @report, @group, 'viewer')"
    )
    return addRows(database, count, () => {
        const [id, report] = [newId(), newId()]
        addReport.run({ id: report, owner: author.id })
        addShare.run({ id, report, group: groupId })
        return id
    })
}

const sharesLeft = (groupId: string) =>
    countOf('SELECT count(*) AS count FROM core_report_shares WHERE group_id = ?', groupId)

/** As the screen does it. */
async function deleteGroup({ connection }: Client, groupId: string) {
    const call = () =>
        connection.call('core.deleteGroup', { groupId }) as Promise<{ isDone: boolean }>
    while (!(await call()).isDone);
}

/** One call that stops after its first part. */
const deletePart = ({ connection }: Client, groupId: string) =>
    connection.call('core.probeDeletePart', { groupId })

const stopped = { isDone: false }

/** The most rows of a collection in one write of the delete. */
const PART = 25

for (const { role, count } of [
    { role: 'owner', count: 1_000 },
    { role: 'admin', count: 1_000 },
    { role: 'admin', count: 0 },
    { role: 'admin', count: 1 },
    { role: 'admin', count: 25 },
    { role: 'admin', count: 26 },
] as const) {
    test(`an ${role} deletes a group of ${count} members, and the log has each of them`, async () => {
        const manager = await clients.signIn(role)
        const group = await makeGroup(count)
        await deleteGroup(manager, group.id)
        expect(isStored(group.id)).toBe(false)
        expect(membersLeft(group.id)).toBe(0)
        expectEntries(manager, group)
    })
}

test.each([
    { role: 'member', refusal: denied },
    // A guest reads no group
    { role: 'guest', refusal: unseen },
] as const)('a $role deletes no group, no member and no share', async ({ role, refusal }) => {
    const user = await clients.signIn(role)
    for (const count of [1, 150]) {
        const group = await makeGroup(count)
        shareReports(count, owner, group.id)
        await expect(deleteGroup(user, group.id)).rejects.toMatchObject(refusal)
        await expect(deletePart(user, group.id)).rejects.toMatchObject(refusal)
        expect(isStored(group.id)).toBe(true)
        expect(membersLeft(group.id)).toBe(count)
        expect(sharesLeft(group.id)).toBe(count)
    }
})

/** A report with no share. */
function makeReport(author: Client) {
    const id = newId()
    openDatabase()
        .prepare("INSERT INTO core_reports (id, owner, title, spec) VALUES (?, ?, 'Sales', '{}')")
        .run(id, author.id)
    return id
}

test('a member takes no share away, also when one comes after the first read', async () => {
    const member = await clients.signIn('member')
    const group = await makeGroup(1)
    shareReports(PART, owner, group.id)
    const args = { groupId: group.id, report: makeReport(owner), share: newId() }
    const call = member.connection.call('core.probeLateShare', args)
    await expect(call).rejects.toMatchObject(denied)
    expect(sharesLeft(group.id)).toBe(PART)
})

test('two managers delete a group at the same time, and each member has one entry', async () => {
    const [first, second] = [await clients.signIn('admin'), await clients.signIn('admin')]
    const group = await makeGroup(1_000)
    const answers = await Promise.allSettled([
        deleteGroup(first, group.id),
        deleteGroup(second, group.id),
    ])
    const refused = answers.filter(({ status }) => status === 'rejected')
    expect(refused).toMatchObject([{ reason: unseen }])
    expect(isStored(group.id)).toBe(false)
    expect(membersLeft(group.id)).toBe(0)
    const entries = [first, second].flatMap(actor => deletedBy(actor, 'group_members'))
    expect(entries.map(({ id }) => id).sort()).toEqual(group.members.toSorted())
})

test('a delete that stopped leaves the group with fewer members, and the next one goes on', async () => {
    const manager = await clients.signIn('admin')
    const group = await makeGroup(250)
    expect(await deletePart(manager, group.id)).toEqual(stopped)
    expect(isStored(group.id)).toBe(true)
    expect(membersLeft(group.id)).toBe(250 - PART)

    // Another manager adds a person in the meantime
    const late = await clients.signIn('member')
    const seat = { id: newId(), group_id: group.id, user: late.id }
    await insert(owner, 'group_members', seat)

    await deleteGroup(manager, group.id)
    expect(isStored(group.id)).toBe(false)
    expect(membersLeft(group.id)).toBe(0)
    expectEntries(manager, { ...group, members: [...group.members, seat.id] })
})

test('the log names the group beside each member of a part', async () => {
    const manager = await clients.signIn('admin')
    const group = await makeGroup(PART + 1, 'Large crew')
    await deletePart(manager, group.id)
    const labels = deletedBy(manager, 'group_members').map(({ label }) => label)
    expect(labels).toHaveLength(PART)
    for (const label of labels) expect(label).toMatch(/^Large crew: Person \d+$/)
})

test('a group that a package needs keeps its members', async () => {
    const group = await makeGroup(150)
    await insert(owner, 'widgets/boards', { id: newId(), group_id: group.id })
    await expect(deleteGroup(owner, group.id)).rejects.toMatchObject({ code: 'conflict' })
    expect(isStored(group.id)).toBe(true)
    expect(membersLeft(group.id)).toBe(150)
})

test('the shares of many reports go with the group, and the log has each of them', async () => {
    const manager = await clients.signIn('admin')
    const author = await clients.signIn('member')
    const group = await makeGroup(150)
    const shares = shareReports(1_000, author, group.id)
    expect(await deletePart(manager, group.id)).toEqual(stopped)
    expect(sharesLeft(group.id)).toBe(1_000 - PART)
    expect(membersLeft(group.id)).toBe(150)
    await deleteGroup(manager, group.id)
    expect(isStored(group.id)).toBe(false)
    expect(sharesLeft(group.id)).toBe(0)
    expectEntries(manager, group)
    const deleted = deletedBy(manager, 'core/report_shares').map(({ id }) => id)
    expect(deleted.sort()).toEqual(shares.toSorted())
})

test('a call with no id is refused', async () => {
    const call = owner.connection.call('core.deleteGroup', {})
    await expect(call).rejects.toMatchObject({ code: 'rejected', reason: 'bad_arguments' })
})
