// A source of a peer can say with its own function whose the bytes are, when no one field says it.
// `register.test.ts` has what core does with the answer. Here the function reads in the transaction of a real recount.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

const BOXES = 'mailproto/mailboxes'

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', mailproto: '>=0.0.1 <1' },
})
`

// A box counts for the member of it, not for its owner: no owner field of the row can say this
const SERVER = `
import { cron, hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    {
        package: 'widgets',
        collection: 'mailproto/mailboxes',
        sizeField: 'used_bytes',
        bytesByUser: async (db, ids) => {
            const members = await db.find('mailproto/members', {
                where: { user: { _in: ids } },
                fields: ['user', 'mailbox'],
                limit: 100,
            })
            const boxes = await db.find('mailproto/mailboxes', {
                where: { id: { _in: members.map(row => row.mailbox) } },
                fields: ['used_bytes'],
                limit: 100,
            })
            const sizes = new Map(boxes.map(box => [box.id, box.used_bytes]))
            const bytes = new Map()
            for (const { user, mailbox } of members) {
                bytes.set(user, (bytes.get(user) ?? 0) + sizes.get(mailbox))
            }
            return bytes
        },
    },
])
rpc.define('widgets.write', async ({ ops }, ctx) => {
    await ctx.admin.db.batch(ops)
})
rpc.define('widgets.recount', async () => {
    await jobs.enqueue('storage-recount', {})
})
`

let directory: string
let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-bytes-by-user-'))
    app = makeScratchApp({ 'manifest.ts': MANIFEST, 'server/index.ts': SERVER })
    addPage(app)
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startWithJobs(() =>
            startWithLog(directory, binary => startServer({ app: app.dir, env: 'test', binary }))
        )
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    owner = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    try {
        await server?.stop()
    } catch (error) {
        throw new Error(`the server did not stop in order:\n${logOf(directory)}`, { cause: error })
    } finally {
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    }
})

const write = (...ops: object[]) => owner.connection.call('widgets.write', { ops })

async function recount() {
    await owner.connection.call('widgets.recount', {})
    await settleJobs(server)
}

async function counters() {
    const all = await rows(owner, 'core/storage_usage')
    return Object.fromEntries(all.map(row => [String(row.entry), row.bytes]))
}

test('the recount takes the bytes of each user from the function of the source', async () => {
    const box = newId()
    const row = { id: newId(), mailbox: box, user: member.id, role: 'owner' }
    await write(
        { create: BOXES, record: { id: box, kind: 'shared', used_bytes: 5 } },
        { create: 'mailproto/members', record: row }
    )
    await recount()
    // The total is the sum of all mailboxes, also those of the other users of the server
    const total = (await counters())['widgets:']
    expect(total).toBeGreaterThanOrEqual(5)
    expect(await counters()).toMatchObject({ [`widgets:${member.id}`]: 5 })

    await write({ delete: 'mailproto/members', id: row.id })
    await recount()
    expect(await counters()).toMatchObject({ 'widgets:': total, [`widgets:${member.id}`]: 0 })
})
