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
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    addUserFunctions,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const FILES = 'widgets/files'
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

const SCHEMA = `
import { and, collection, defineSchema, int, relation } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    files: collection({
        fields: { size: int({ required: true }), owner: relation('users', { onDelete: 'cascade' }) },
        indexes: [{ fields: ['owner', 'size'] }],
        rules: everyone,
    }),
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
    { package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' },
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
        'schema.ts': SCHEMA,
        'server/index.ts': SERVER,
    })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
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
            DELETE FROM mailproto_threads; DELETE FROM mailproto_mailboxes; DELETE FROM widgets_files;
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

const file = (size: number, user: string) => ({
    create: FILES,
    record: { id: newId(), size, owner: user },
})

async function recount() {
    await owner.connection.call('widgets.recount', {})
    await settleJobs(server)
}

const limitOfEachUser = (value: number) =>
    insert(owner, 'core/settings', { id: newId(), ...STORAGE_LIMIT, value })

const ofMember = (total: number, ofUser: number) => ({
    'widgets:': total,
    [`widgets:${member.id}`]: ofUser,
})

describe('the storage of a peer', () => {
    test('counts only at the recount', async () => {
        await write(box(5, member.id), box(100, null))
        expect(await counters()).toEqual({})
        await recount()
        expect(await counters()).toEqual(ofMember(105, 5))
    })

    test('follows an update and a delete at the next recount', async () => {
        const made = box(5, member.id)
        await write(made)
        await recount()
        const { id } = made.record
        await write({ update: BOXES, id, set: { used_bytes: 9 } })
        await recount()
        expect(await counters()).toEqual(ofMember(9, 9))
        await write({ delete: BOXES, id })
        await recount()
        expect(await counters()).toEqual(ofMember(0, 0))
    })

    test('a source with no owner field counts only in the total', async () => {
        const made = box(0, member.id)
        const thread = { id: newId(), mailbox: made.record.id, message_count: 7 }
        await write(made, { create: THREADS, record: thread })
        await recount()
        expect(await counters()).toEqual({ 'widgets:': 7 })
    })

    // A mail server that cannot write refuses an incoming mail
    test('a write of the peer past a limit is not refused', async () => {
        await limitOfEachUser(10)
        await write(box(11, member.id), box(ORG_LIMIT + 1, null))
        await recount()
        expect(await counters()).toEqual(ofMember(ORG_LIMIT + 12, 11))
        await write(box(1, member.id))
    })
})

describe('an own source and a peer source', () => {
    test('are one counter, which the hook and the recount keep right', async () => {
        const own = file(3, member.id)
        await write(own, box(5, member.id))
        expect(await counters()).toEqual(ofMember(3, 3))
        await recount()
        expect(await counters()).toEqual(ofMember(8, 8))
        await write(file(2, member.id))
        expect(await counters()).toEqual(ofMember(10, 10))
        await write({ delete: FILES, id: own.record.id })
        expect(await counters()).toEqual(ofMember(7, 7))
        await recount()
        expect(await counters()).toEqual(ofMember(7, 7))
    })

    test('the bytes of the peer stop an own write', async () => {
        await limitOfEachUser(10)
        await write(box(9, member.id))
        await recount()
        await expect(write(file(2, member.id))).rejects.toMatchObject({
            reason: 'storage_full',
            field: 'size',
        })
        expect(await counters()).toEqual(ofMember(9, 9))
    })
})

// Ferrobase keeps this border, so core does not. With no hook, the start does not tell: the recount does
test('a collection of a package that is not a peer fails the recount', async () => {
    const other = makeScratchApp({
        'manifest.ts': manifest(''),
        'schema.ts': SCHEMA,
        'server/index.ts': SERVER,
    })
    try {
        addPage(other)
        other.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
        const file = join(other.dir, 'package.json')
        const json = JSON.parse(readFileSync(file, 'utf8'))
        json.ferrobase.packages = ['mailproto']
        writeFileSync(file, JSON.stringify(json))
        const alone = await start(other)
        const callers = testClients(alone)
        try {
            const caller = await callers.signIn('owner')
            await caller.connection.call('widgets.recount', {})
            await vi.waitFor(
                () =>
                    expect(
                        linesOf(directory, 'a recount of the storage', 'collection_not_a_peer')
                    ).not.toEqual([]),
                { timeout: 5000 }
            )
        } finally {
            callers.close()
            await alone.stop()
        }
    } finally {
        other.remove()
    }
})
