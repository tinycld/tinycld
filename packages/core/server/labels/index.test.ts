import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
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
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// `bindLabels` in a package with records that can go with their folder, with a trash, and with the audit log

const SCHEMA = `
import { collection, date, defineSchema, inList, relation, text, user } from '@ferrobase/client/schema'
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
const rules = { read: notGuest, create: notGuest, update: notGuest, delete: notGuest }
export default defineSchema({
    folders: collection({ fields: { title: text() }, rules }),
    parts: collection({
        fields: {
            title: text(),
            folder: relation('folders', { onDelete: 'cascade' }),
            deleted_at: date(),
        },
        indexes: [{ fields: ['folder'] }],
        rules,
    }),
})
`

const SERVER = `
import { cron, hooks, jobs, newId, reject, routes } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'
import { bindLabels } from '@tinycld/core/server/labels'

bindLabels({ cron, hooks, jobs }, 'widgets/parts')
auditCollection({ hooks }, 'widgets/parts', { label: 'title' })
// A refusal after the hook of the labels, so that its work must go back too
hooks.beforeCommit('widgets/parts', async ({ changes }) => {
    if (changes.some(({ operation, old }) => operation === 'delete' && old.title === 'Locked')) {
        throw reject('locked', 'This part stays.')
    }
})

const admin = { public: true }
// A folder with parts, and on each part the same labels of each of the users
routes.post('/fill', async (request, { admin: { db } }) => {
    const { parts, users, labels } = await request.json()
    const folder = (await db.create('widgets/folders', { title: 'Box' })).id
    const ids = Array.from({ length: parts }, () => newId())
    await db.batch(ids.map(id => ({ create: 'widgets/parts', record: { id, title: 'Nut', folder, deleted_at: null } })))
    for (const user of users) {
        const names = Array.from({ length: labels }, () => newId())
        await db.batch(names.map(id => ({
            create: 'core/labels',
            record: { id, name: id, color: 'red', scope: 'personal', user },
        })))
        for (const record_id of ids) {
            await db.batch(names.map(label => ({
                create: 'core/label_assignments',
                record: { label, record_id, collection: 'widgets/parts', user },
            })))
        }
    }
    return Response.json({ folder, ids })
}, admin)
routes.post('/count', async (request, { admin: { db } }) => {
    const { ids } = await request.json()
    let count = 0
    for (let start = 0; start < ids.length; start += 100) {
        const [all] = await db.aggregate('core/label_assignments', {
            where: { collection: { _eq: 'widgets/parts' }, record_id: { _in: ids.slice(start, start + 100) } },
            measures: [{ fn: 'count', as: 'rows' }],
        })
        count += Number(all?.values.rows ?? 0)
    }
    return Response.json({ count })
}, admin)
// Assignments of records that never were there, as many as one label can have
routes.post('/orphans', async (request, { admin: { db } }) => {
    const { label, user, count } = await request.json()
    const ids = Array.from({ length: count }, () => newId())
    await db.batch(ids.map(record_id => ({
        create: 'core/label_assignments',
        record: { label, record_id, collection: 'widgets/parts', user },
    })))
    return Response.json({ ids })
}, admin)
routes.post('/sweep', async () => {
    await jobs.enqueue('widgets.parts.lost-labels', { collection: 'widgets/parts' })
    return Response.json({})
}, admin)
`

const PARTS = 'widgets/parts'
const ASSIGNMENTS = 'core/label_assignments'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let member: SignedInClient
let other: SignedInClient
let label: string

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
    other = await clients.signIn('member')
    const row = { name: 'Urgent', color: 'red', scope: 'shared', user: null }
    label = (await insert(owner, 'core/labels', { id: newId(), ...row })).id
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

async function post(path: string, body: unknown) {
    const answer = await server.fetch(`/api/widgets/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    expect(answer.ok, await answer.clone().text()).toBe(true)
    return answer.json()
}

const makeFolder = async () =>
    (await insert(owner, 'widgets/folders', { id: newId(), title: 'Box' })).id

const makePart = async (folder: string | null = null, title = 'Nut') =>
    (await insert(owner, PARTS, { id: newId(), title, folder, deleted_at: null })).id

const assign = (by: SignedInClient, record_id: string, collection = PARTS) =>
    insert(by, ASSIGNMENTS, { id: newId(), label, record_id, collection, user: by.id })

/** What a badge of the label counts for one user. */
async function countOf(by: SignedInClient, record: string, collection = PARTS) {
    const all = await rows(by, ASSIGNMENTS)
    return all.filter(row => row.record_id === record && row.collection === collection).length
}

const storedOf = async (ids: string[]): Promise<number> => (await post('count', { ids })).count

async function sweep() {
    await post('sweep', {})
    await settleJobs(server)
}

describe('the delete of a labelled record', () => {
    test('takes the assignments of each user away, and no other ones', async () => {
        const gone = await makePart()
        const kept = await makePart()
        await assign(owner, gone)
        await assign(member, gone)
        await assign(owner, kept)
        // The same id in another collection is another record
        await assign(owner, gone, 'widgets/folders')

        await remove(owner, PARTS, gone)
        await settleJobs(server)

        expect(await countOf(owner, gone)).toBe(0)
        expect(await countOf(member, gone)).toBe(0)
        expect(await countOf(owner, kept)).toBe(1)
        expect(await countOf(owner, gone, 'widgets/folders')).toBe(1)
    })

    test('does so for records that go with their folder, more than one list of a filter', async () => {
        const folder = await makeFolder()
        const parts: string[] = []
        for (let index = 0; index < 101; index++) parts.push(await makePart(folder))
        for (const part of parts) await assign(member, part)

        await remove(owner, 'widgets/folders', folder)
        await settleJobs(server)

        expect(await storedOf(parts)).toBe(0)
    })

    // More rows than one read of the server gives: 2 users, 100 labels each, 101 records
    test('is not refused for the many labels that members put there', async () => {
        const users = [member.id, other.id]
        const { folder, ids } = await post('fill', { parts: 101, users, labels: 100 })
        expect(await storedOf(ids)).toBe(20_200)

        await remove(owner, 'widgets/folders', folder)
        await settleJobs(server)

        expect(await storedOf(ids)).toBe(0)
    }, 120_000)

    // 10,000 deletes are more than the time of one hook
    test('is not refused for the many labels of one member', async () => {
        const { folder, ids } = await post('fill', { parts: 100, users: [member.id], labels: 100 })

        await remove(owner, 'widgets/folders', folder)
        await settleJobs(server)

        expect(await storedOf(ids)).toBe(0)
    }, 120_000)

    // The number that `CONVERSION.md` states, with the audit log on the collection
    test('can take 200 records in one write, with the audit log', async () => {
        const { folder, ids } = await post('fill', { parts: 200, users: [member.id], labels: 2 })

        await remove(owner, 'widgets/folders', folder)
        await settleJobs(server)

        expect(await storedOf(ids)).toBe(0)
    }, 60_000)

    test('that is refused keeps the assignments', async () => {
        const part = await makePart(null, 'Locked')
        await assign(owner, part)

        await expect(remove(owner, PARTS, part)).rejects.toMatchObject({ reason: 'locked' })
        await settleJobs(server)

        expect(await countOf(owner, part)).toBe(1)
    })
})

describe('the daily check', () => {
    test('takes the assignments of records that are not there, and keeps those of a trash', async () => {
        const trashed = await makePart()
        await assign(owner, trashed)
        await update(owner, PARTS, trashed, { deleted_at: Date.now() })
        // As one of a device that was offline, which arrives after the delete of the record
        const never = newId()
        await assign(member, never)

        await sweep()

        expect(await storedOf([never])).toBe(0)
        expect(await countOf(owner, trashed)).toBe(1)
    })

    test('goes through more than one page', async () => {
        const { ids } = await post('orphans', { label, user: member.id, count: 1200 })
        expect(await storedOf(ids)).toBe(1200)

        await sweep()

        expect(await storedOf(ids)).toBe(0)
    })
})
