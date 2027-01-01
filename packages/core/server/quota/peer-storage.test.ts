// A package counts the bytes that a required peer holds. The peer here is the Rust package `mailproto` of the binary.
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    addUserFunctions,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const BOXES = 'mailproto/mailboxes'
const THREADS = 'mailproto/threads'
const ORG_LIMIT = 1_000_000

const manifest = (peers: string) => `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2'${peers} },
})
`

// A write of server code with full authority stands for a write of the peer: both run the hooks and no rule
const SERVER = `
import { cron, hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    { package: 'widgets', collection: 'mailproto/mailboxes', sizeField: 'used_bytes', ownerField: 'owner' },
    // No owner: the bytes are only in the total
    { package: 'widgets', collection: 'mailproto/threads', sizeField: 'message_count' },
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

function withDatabase<T>(run: (database: DatabaseSync) => T): T {
    const [path] = globSync(join(directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        addUserFunctions(database)
        return run(database)
    } finally {
        database.close()
    }
}

const start = (scratch: ScratchApp) =>
    startWithLog(directory, binary => startServer({ app: scratch.dir, env: 'test', binary }))

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-peer-quota-'))
    app = makeScratchApp({
        'manifest.ts': manifest(", mailproto: '>=0.0.1 <1'"),
        'server/index.ts': SERVER,
    })
    addPage(app)
    vi.stubEnv('TMPDIR', directory)
    vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(ORG_LIMIT))
    try {
        server = await startWithJobs(() => start(app))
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

beforeEach(() => {
    withDatabase(database =>
        database.exec(`
            BEGIN IMMEDIATE;
            DELETE FROM mailproto_threads; DELETE FROM mailproto_mailboxes;
            DELETE FROM core_storage_usage; DELETE FROM core_settings;
            COMMIT;
        `)
    )
})

const write = (...ops: object[]) => owner.connection.call('widgets.write', { ops })

const box = (bytes: number, user: string | null) => ({
    create: BOXES,
    record: { id: newId(), kind: user ? 'personal' : 'shared', owner: user, used_bytes: bytes },
})

async function counters() {
    const all = await rows(owner, 'core/storage_usage')
    return Object.fromEntries(all.map(row => [String(row.entry), row.bytes]))
}

describe('the storage of a peer', () => {
    test('counts for the package that names it, and for the owner', async () => {
        await write(box(5, member.id), box(100, null))
        expect(await counters()).toEqual({ 'widgets:': 105, [`widgets:${member.id}`]: 5 })
    })

    test('follows an update and a delete', async () => {
        const made = box(5, member.id)
        await write(made)
        const { id } = made.record
        await write({ update: BOXES, id, set: { used_bytes: 9 } })
        expect(await counters()).toEqual({ 'widgets:': 9, [`widgets:${member.id}`]: 9 })
        await write({ delete: BOXES, id })
        expect(await counters()).toEqual({ 'widgets:': 0, [`widgets:${member.id}`]: 0 })
    })

    test('a source with no owner field counts only in the total', async () => {
        const made = box(0, member.id)
        const thread = { id: newId(), mailbox: made.record.id, message_count: 7 }
        await write(made, { create: THREADS, record: thread })
        expect(await counters()).toEqual({ 'widgets:': 7 })
    })

    test('a write past a limit is refused at the size field', async () => {
        await insert(owner, 'core/settings', { id: newId(), ...STORAGE_LIMIT, value: 10 })
        await expect(write(box(11, member.id))).rejects.toMatchObject({
            reason: 'storage_full',
            field: 'used_bytes',
        })
        await expect(write(box(ORG_LIMIT + 1, null))).rejects.toMatchObject({
            reason: 'storage_full',
        })
        expect(await counters()).toEqual({})
    })

    test('the recount sums the rows of the peer', async () => {
        await write(box(5, member.id), box(100, null))
        withDatabase(database => database.exec('UPDATE core_storage_usage SET bytes = 1'))
        await owner.connection.call('widgets.recount', {})
        await settleJobs(server)
        expect(await counters()).toEqual({ 'widgets:': 105, [`widgets:${member.id}`]: 5 })
    })
})

// Ferrobase keeps this border, so core does not
test('a collection of a package that is not a peer stops the start', async () => {
    const other = makeScratchApp({ 'manifest.ts': manifest(''), 'server/index.ts': SERVER })
    try {
        addPage(other)
        const file = join(other.dir, 'package.json')
        const json = JSON.parse(readFileSync(file, 'utf8'))
        json.ferrobase.packages = ['mailproto']
        writeFileSync(file, JSON.stringify(json))
        await expect(start(other)).rejects.toThrow(
            'names mailproto/mailboxes, a collection of a package that is not a peer of widgets'
        )
    } finally {
        other.remove()
    }
})
