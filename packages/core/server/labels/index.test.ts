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
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// `bindLabels` in a package with records that can go with their folder, and with a trash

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
import { hooks } from 'ferrobase:server'
import { bindLabels } from '@tinycld/core/server/labels'

bindLabels({ hooks }, 'widgets/parts')
`

const PARTS = 'widgets/parts'
const ASSIGNMENTS = 'core/label_assignments'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let member: SignedInClient
let label: string

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    member = await clients.signIn('member')
    const row = { name: 'Urgent', color: 'red', scope: 'shared', user: null }
    label = (await insert(owner, 'core/labels', { id: newId(), ...row })).id
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const makeFolder = async () =>
    (await insert(owner, 'widgets/folders', { id: newId(), title: 'Box' })).id

const makePart = async (folder: string | null = null) =>
    (await insert(owner, PARTS, { id: newId(), title: 'Nut', folder, deleted_at: null })).id

const assign = (by: SignedInClient, record_id: string, collection = PARTS) =>
    insert(by, ASSIGNMENTS, { id: newId(), label, record_id, collection, user: by.id })

/** What a badge of the label counts for one user. */
async function countOf(by: SignedInClient, record: string, collection = PARTS) {
    const all = await rows(by, ASSIGNMENTS)
    return all.filter(row => row.record_id === record && row.collection === collection).length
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

        const left = await rows(member, ASSIGNMENTS)
        expect(left.filter(row => parts.includes(String(row.record_id)))).toEqual([])
    })

    // Without a limit, one member could put so many rows on a record that nobody can delete it
    test('stays possible: one user has at most 100 labels on a record', async () => {
        const part = await makePart()
        const put = async () => {
            const row = { name: 'Mine', color: 'red', scope: 'personal', user: member.id }
            const own = (await insert(member, 'core/labels', { id: newId(), ...row })).id
            return insert(member, ASSIGNMENTS, {
                id: newId(),
                label: own,
                record_id: part,
                collection: PARTS,
                user: member.id,
            })
        }
        for (let index = 0; index < 100; index++) await put()

        await expect(put()).rejects.toMatchObject({ code: 'rejected', reason: 'too_many_labels' })
        // The limit is for each user
        await assign(owner, part)
        await remove(owner, PARTS, part)
        expect(await countOf(member, part)).toBe(0)
    })

    test('leaves the labels of a record that only goes to a trash', async () => {
        const part = await makePart()
        await assign(owner, part)

        await update(owner, PARTS, part, { deleted_at: Date.now() })

        expect(await countOf(owner, part)).toBe(1)
    })
})
