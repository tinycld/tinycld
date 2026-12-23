import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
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
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const GB = 2 ** 30
const FILES = 'widgets/files'
const NOTES = 'widgets/notes'
const USAGE = 'core/storage_usage'
const ORG_LIMIT = 100 * GB

const SCHEMA = `
import { and, collection, defineSchema, int, relation, text } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    folders: collection({ fields: { name: text() }, rules: everyone }),
    files: collection({
        fields: {
            name: text(),
            size: int({ required: true }),
            folder: relation('folders', { onDelete: 'cascade' }),
            owner: relation('users', { onDelete: 'setNull' }),
        },
        indexes: [{ fields: ['folder'] }, { fields: ['owner'] }],
        rules: everyone,
    }),
    // Shared data: nobody owns it
    notes: collection({ fields: { bytes: int() }, rules: everyone }),
    // It goes with its owner
    drafts: collection({
        fields: { size: int({ required: true }), owner: relation('users', { onDelete: 'cascade' }) },
        rules: everyone,
    }),
})
`

const SERVER = `
import { cron, hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { registerStorageSources } from '../../../lib/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    { package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' },
    { package: 'widgets', collection: 'widgets/notes', sizeField: 'bytes' },
    { package: 'widgets', collection: 'widgets/drafts', sizeField: 'size', ownerField: 'owner' },
])
jobs.define('add', async ({ payload, db }) => {
    try {
        await db.create('widgets/files', payload)
    } catch (error) {
        await db.create('widgets/folders', { name: error.reason })
    }
})
rpc.define('widgets.addInJob', async file => {
    await jobs.enqueue('add', file)
})
rpc.define('widgets.recount', async ({ times }) => {
    for (let run = 0; run < times; run += 1) await jobs.enqueue('storage-recount', {})
})
`

// Only a seed can take the row of a user out of `users`: the delete by an admin keeps it
const SEED = `
import { defineSeed } from '@ferrobase/client/seed'

export default defineSeed(async ctx => {
    if (ctx.env !== 'test-leaver') return
    const email = 'leaver@widgets.test'
    const { id } = await ctx.users.create({ email, name: 'Leaver', role: 'member', password: 'LeaverPass1234!' })
    await ctx.db.create('widgets/files', { id: ctx.id('file'), name: 'a', size: 5, owner: id })
    await ctx.db.create('widgets/drafts', { id: ctx.id('draft'), size: 7, owner: id })
    await ctx.users.delete(email)
})
`

/**
 * A feature cannot import a file of core before G25 closes. A file outside `packages/` can be shared, so the copies go
 * to `lib/`: the objects of the package then work in a function that is not of the package, as they will after G25.
 */
function addModules(app: ScratchApp): void {
    const target = join(app.dir, 'lib/quota')
    mkdirSync(target, { recursive: true })
    for (const path of ['quota/storage-source', 'internal/quota/usage', 'internal/quota/recount']) {
        const text = readFileSync(resolve(import.meta.dirname, '..', `${path}.ts`), 'utf8')
        const name = path.split('/').at(-1)
        writeFileSync(
            join(target, `${name}.ts`),
            text.replaceAll('@tinycld/core/server/internal/quota/', './')
        )
    }
}

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let a: SignedInClient
let b: SignedInClient
let directory: string

/** The database file, for a write with no hook. */
function withDatabase<T>(run: (database: DatabaseSync) => T): T {
    const [path] = globSync(join(directory, '*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        return run(database)
    } finally {
        database.close()
    }
}

beforeAll(async () => {
    // The data of the server goes there
    directory = mkdtempSync(join(tmpdir(), 'tinycld-quota-'))
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER, 'seed.ts': SEED })
    addModules(app)
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    vi.stubEnv('TMPDIR', directory)
    vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(ORG_LIMIT))
    try {
        server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    owner = await clients.signIn('owner')
    a = await clients.signIn('member')
    b = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    rmSync(directory, { recursive: true, force: true })
})

// Each test starts with no file, no counter and no limit of a user
beforeEach(() =>
    withDatabase(database =>
        database.exec(`
            DELETE FROM widgets_files; DELETE FROM widgets_folders; DELETE FROM widgets_notes;
            DELETE FROM widgets_drafts; DELETE FROM core_storage_usage; DELETE FROM core_settings;
        `)
    )
)

const setUserLimit = (value: number) =>
    insert(owner, 'core/settings', { id: newId(), ...STORAGE_LIMIT, value })

const fileOf = (user: SignedInClient, size: number, folder: string | null = null) => ({
    id: newId(),
    name: 'file',
    size,
    folder,
    owner: user.id,
})
const addFile = (user: SignedInClient, size: number) => insert(user, FILES, fileOf(user, size))
const addNote = (bytes: number) => insert(a, NOTES, { id: newId(), bytes })

/** The counters by their entry, without the package. The total has the empty text. */
async function counters() {
    const all = await rows(owner, USAGE)
    return Object.fromEntries(
        all.map(row => [String(row.entry).replace('widgets:', ''), row.bytes])
    )
}

const setCounters = (bytes: number) =>
    withDatabase(database => database.prepare('UPDATE core_storage_usage SET bytes = ?').run(bytes))

async function recount(times = 1) {
    await owner.connection.call('widgets.recount', { times })
    await server.jobs.idle()
}

const full = (field: string, message: string | RegExp) => ({
    code: 'rejected',
    reason: 'storage_full',
    field,
    message: expect.stringMatching(message),
})

describe('the counters', () => {
    test('have the bytes of the package and of each owner, and shared data only in the total', async () => {
        await addFile(a, 5)
        await addFile(b, 7)
        await addNote(100)
        await insert(a, FILES, { ...fileOf(a, 1000), owner: null })
        expect(await counters()).toEqual({ '': 1112, [a.id]: 5, [b.id]: 7 })
    })

    test('follow an update and a delete', async () => {
        const { id } = await addFile(a, 5)
        await update(a, FILES, id, { size: 9 })
        expect(await counters()).toEqual({ '': 9, [a.id]: 9 })
        await update(a, FILES, id, { name: 'other' })
        await update(a, FILES, id, { size: 2 })
        expect(await counters()).toEqual({ '': 2, [a.id]: 2 })
        await remove(a, FILES, id)
        expect(await counters()).toEqual({ '': 0, [a.id]: 0 })
    })

    test('move with the owner', async () => {
        const { id } = await addFile(a, 5)
        await update(a, FILES, id, { owner: b.id })
        expect(await counters()).toEqual({ '': 5, [a.id]: 0, [b.id]: 5 })
    })

    test('a cascade gives the bytes back', async () => {
        const folder = newId()
        await insert(a, 'widgets/folders', { id: folder, name: 'folder' })
        for (const size of [1, 2, 3]) await insert(a, FILES, fileOf(a, size, folder))
        expect(await counters()).toEqual({ '': 6, [a.id]: 6 })
        await remove(a, 'widgets/folders', folder)
        expect(await counters()).toEqual({ '': 0, [a.id]: 0 })
    })

    test('a delete makes no counter, and takes none below 0', async () => {
        const first = await addFile(a, 5)
        const second = await addFile(a, 5)
        setCounters(3)
        await remove(a, FILES, first.id)
        expect(await counters()).toEqual({ '': 0, [a.id]: 0 })
        withDatabase(database => database.exec('DELETE FROM core_storage_usage'))
        await remove(a, FILES, second.id)
        expect(await counters()).toEqual({})
    })

    // Only a seed can take the row of a user away. It runs no hook: the total of 12 has the draft of 7 bytes, which is
    // gone, until the recount.
    test('a user row that goes away takes its counter', () => {
        const data = mkdtempSync(join(tmpdir(), 'tinycld-quota-leaver-'))
        try {
            app.run(['seed', '--env', 'test-leaver', '--data', data])
            const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
            const found = database.prepare('SELECT entry, bytes FROM core_storage_usage').all()
            database.close()
            expect(found).toEqual([{ entry: 'widgets:', bytes: 12 }])
        } finally {
            rmSync(data, { recursive: true, force: true })
        }
    })

    // The row in `users` stays (G78), so the counter does too
    test('the counter of a user that an admin deletes follows the files', async () => {
        const leaver = await clients.signIn('member')
        const { id } = await addFile(leaver, 5)
        const answer = await owner.fetch(`/api/auth/admin/users/${leaver.id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
        })
        expect(answer.ok, await answer.text()).toBe(true)
        setCounters(1)
        await recount()
        expect(await counters()).toEqual({ '': 5, [leaver.id]: 5 })
        await update(a, FILES, id, { owner: a.id })
        expect(await counters()).toEqual({ '': 5, [leaver.id]: 0, [a.id]: 5 })
    })
})

describe('a write over the limit', () => {
    test('two writes at the same time cannot pass one limit', async () => {
        const results = await Promise.allSettled([addFile(a, 60 * GB), addFile(b, 60 * GB)])
        expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
        expect((await counters())['']).toBe(60 * GB)
        expect(await rows(owner, FILES)).toHaveLength(1)
    })

    test('names the field and tells the sizes', async () => {
        await addFile(a, 99 * GB)
        await expect(addFile(a, 2 * GB)).rejects.toMatchObject(
            full(
                'size',
                /^Organization storage limit exceeded: 99\.0 GB used of 100\.0 GB limit, 1\.0 GB available but 2\.0 GB requested$/
            )
        )
        await expect(addNote(2 * GB)).rejects.toMatchObject(full('bytes', /^Organization/))
    })

    test('is exact to one byte above 2^32', async () => {
        await setUserLimit(6 * GB)
        await addFile(a, 6 * GB - 1)
        await addFile(a, 1)
        await expect(addFile(a, 1)).rejects.toMatchObject(
            full(
                'size',
                /^User storage limit exceeded: 6\.0 GB used of 6\.0 GB limit, 0 B available but 1 B requested$/
            )
        )
        expect(await counters()).toEqual({ '': 6 * GB, [a.id]: 6 * GB })
    })

    test('is refused for a guest too', async () => {
        await setUserLimit(5)
        await expect(addFile(b, 6)).rejects.toMatchObject(full('size', /^User/))
        expect(await counters()).toEqual({})
    })

    test('has the limit of the organization first', async () => {
        await setUserLimit(5)
        await expect(addFile(a, 101 * GB)).rejects.toMatchObject(full('size', /^Organization/))
    })

    test('a user over a new, lower limit can still delete and shrink', async () => {
        const first = await addFile(a, 10)
        await setUserLimit(5)
        await update(a, FILES, first.id, { size: 8 })
        await update(a, FILES, first.id, { name: 'other' })
        const larger = update(a, FILES, first.id, { size: 9 })
        await expect(larger).rejects.toMatchObject(full('size', /^User/))
        await remove(a, FILES, first.id)
        expect(await counters()).toEqual({ '': 0, [a.id]: 0 })
    })

    test('counts the new owner, and not the user who writes', async () => {
        await setUserLimit(5)
        await addFile(b, 3)
        const { id } = await addFile(a, 3)
        const move = update(a, FILES, id, { owner: b.id })
        await expect(move).rejects.toMatchObject(full('size', /^User/))
        expect(await counters()).toEqual({ '': 6, [a.id]: 3, [b.id]: 3 })
    })

    test('is refused for a job too, which has no user', async () => {
        await setUserLimit(5)
        await owner.connection.call('widgets.addInJob', { size: 6, owner: a.id })
        await server.jobs.idle()
        expect(await rows(owner, FILES)).toEqual([])
        expect(await rows(owner, 'widgets/folders')).toMatchObject([{ name: 'storage_full' }])
    })
})

describe('the recount', () => {
    test('repairs a counter that raw SQL made wrong, also over the limit', async () => {
        await addFile(a, 8)
        await addNote(2)
        await setUserLimit(5)
        setCounters(1)
        await recount()
        expect(await counters()).toEqual({ '': 10, [a.id]: 8 })
        const repaired = await rows(owner, USAGE)
        expect(repaired.every(row => typeof row.recounted === 'number')).toBe(true)
        // A row that is right does not change
        await recount()
        expect(await rows(owner, USAGE)).toEqual(repaired)
        // The next write is checked again
        await expect(addFile(a, 1)).rejects.toMatchObject(full('size', /^User/))
    })

    test('makes the counters that are missing, and empties those of no file', async () => {
        const { id } = await addFile(a, 8)
        await addFile(b, 4)
        withDatabase(database => {
            database.prepare('DELETE FROM widgets_files WHERE id = ?').run(id)
            database.prepare('DELETE FROM core_storage_usage WHERE user = ?').run(b.id)
        })
        await recount()
        expect(await counters()).toEqual({ '': 4, [a.id]: 0, [b.id]: 4 })
    })

    test('two recounts and many writes at the same time lose nothing', async () => {
        await addFile(a, 1)
        setCounters(1000)
        // One after the other: the client drops a write that it must send again when a later one was stored first
        const write = async () => {
            for (let count = 0; count < 30; count += 1) await addFile(a, 1)
        }
        await Promise.all([owner.connection.call('widgets.recount', { times: 2 }), write()])
        await server.jobs.idle()
        expect(await counters()).toEqual({ '': 31, [a.id]: 31 })
    })

    // A filter has at most 100 values
    test('has no limit of the number of owners', async () => {
        const users: { id: string }[] = []
        while (users.length < 120) users.push(await server.signIn())
        const folder = newId()
        await insert(a, 'widgets/folders', { id: folder, name: 'folder' })
        const files = users.map(({ id }) => ({ ...fileOf(a, 2, folder), owner: id }))
        await a.connection.write(
            files.map(row => ({ op: 'insert', collection: FILES, row })),
            { jsonFields: new Set() }
        )
        const expected = Object.fromEntries(users.map(({ id }) => [id, 2]))
        expect(await counters()).toEqual({ ...expected, '': 240 })
        setCounters(1)
        await recount()
        expect(await counters()).toEqual({ ...expected, '': 240 })
        await remove(a, 'widgets/folders', folder)
        expect(new Set(Object.values(await counters()))).toEqual(new Set([0]))
    })

    // The last test: the sessions end when the clock moves
    test('runs each day', async () => {
        await addFile(a, 8)
        setCounters(1)
        await server.clock.advance(24 * 60 * 60 * 1000)
        await server.jobs.idle()
        const found = withDatabase(database =>
            database.prepare('SELECT bytes FROM core_storage_usage').all()
        )
        expect(found).toEqual([{ bytes: 8 }, { bytes: 8 }])
    })
})
