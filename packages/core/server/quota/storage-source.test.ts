import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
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
import { type TestServer, untilPasses } from '@tinycld/core/server/internal/test-server'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const GB = 2 ** 30
const FILES = 'widgets/files'
const NOTES = 'widgets/notes'
const USAGE = 'core/storage_usage'
const ORG_LIMIT = 100 * GB
const MAX = Number.MAX_SAFE_INTEGER
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

const SCHEMA = `
import { and, collection, defineSchema, eq, int, relation, text, user } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
const isMine = row => eq(row.owner, user.id)
export default defineSchema({
    folders: collection({ fields: { name: text() }, rules: everyone }),
    files: collection({
        fields: {
            name: text(),
            size: int({ required: true }),
            folder: relation('folders', { onDelete: 'cascade' }),
            owner: relation('users', { onDelete: 'setNull' }),
        },
        indexes: [{ fields: ['folder'] }, { fields: ['owner', 'size'] }],
        rules: everyone,
    }),
    // Shared data: nobody owns it
    notes: collection({ fields: { bytes: int() }, indexes: [{ fields: ['bytes'] }], rules: everyone }),
    // It goes with its owner, and has the rules of the example in CONVERSION.md
    drafts: collection({
        fields: { size: int({ required: true }), owner: relation('users', { onDelete: 'cascade' }) },
        indexes: [{ fields: ['owner', 'size'] }],
        rules: { read: isMine, create: isMine, update: isMine, delete: isMine },
    }),
})
`

const SERVER = `
import { cron, hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { registerStorageSources } from '../../../lib/quota/storage-source'

// With { hold: true }, the first part stays open for 400 ms after its sums and its writes. No timer works there.
const withHold = db => ({
    transaction: (part, options) =>
        db.transaction(async tx => {
            const result = await part(tx)
            if (options.key === 'storage-recount-owners-') {
                log.warn('widgets.test', 'the recount is open')
                const end = Date.now() + 400
                while (Date.now() < end) {}
            }
            return result
        }, options),
})
const recountJobs = {
    define: (name, run) =>
        jobs.define(name, ({ db, job, payload }) =>
            run({ job, db: payload?.hold ? withHold(db) : db })
        ),
}
registerStorageSources({ cron, hooks, jobs: recountJobs, log, reject }, [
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
rpc.define('widgets.recount', async ({ times, hold = false }) => {
    for (let run = 0; run < times; run += 1) await jobs.enqueue('storage-recount', { hold })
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

const serverLog = () => readFileSync(join(directory, 'server.log'), 'utf8')

/** The server binary with its log in a file: `startServer` does not give the log. */
function loggedBinary(): string {
    const path = join(directory, 'server.sh')
    const log = join(directory, 'server.log')
    // Without the file, a script that cannot run would show a file that is missing and not its own error
    writeFileSync(log, '', { flag: 'a' })
    writeFileSync(path, `#!/bin/sh\nexec '${app.binary}' "$@" 2>>'${log}'\n`, { mode: 0o755 })
    return path
}

async function start(orgLimit: number) {
    vi.stubEnv('TMPDIR', directory)
    vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(orgLimit))
    try {
        server = await startServer({ app: app.dir, env: 'test', binary: loggedBinary() })
    } catch (error) {
        throw new Error(`the server did not start:\n${serverLog()}`, { cause: error })
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    owner = await clients.signIn('owner')
    a = await clients.signIn('member')
    b = await clients.signIn('guest')
}

async function stop() {
    clients?.close()
    try {
        await server?.stop()
    } catch (error) {
        throw new Error(`the server did not stop in order:\n${serverLog()}`, { cause: error })
    }
}

beforeAll(async () => {
    // The data of the server goes there
    directory = mkdtempSync(join(tmpdir(), 'tinycld-quota-'))
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER, 'seed.ts': SEED })
    addModules(app)
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    await start(ORG_LIMIT)
})

afterAll(async () => {
    try {
        await stop()
    } finally {
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    }
})

// Each test starts with no file, no counter and no limit of a user. It is one transaction: a write between two of the
// deletes would keep its file and lose its bytes. A test must wait for each write that it sends, also after a refusal: a
// write that lands later adds its file to the next test.
let logStart = 0
beforeEach(() => {
    logStart = serverLog().length
    withDatabase(database =>
        database.exec(`
            BEGIN IMMEDIATE;
            DELETE FROM widgets_files; DELETE FROM widgets_folders; DELETE FROM widgets_notes;
            DELETE FROM widgets_drafts; DELETE FROM core_storage_usage; DELETE FROM core_settings;
            DELETE FROM _jobs WHERE name = 'storage-recount';
            COMMIT;
        `)
    )
})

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

/** The bytes of the rows in the database, in the form of `counters`. */
const stored = () =>
    withDatabase(database => {
        const total = database.prepare(
            "SELECT '' AS entry, coalesce(sum(size), 0) AS bytes FROM widgets_files"
        )
        // A user whose last file is gone keeps a counter of 0
        const owners = database.prepare(`
            SELECT id AS entry, coalesce(sum(size), 0) AS bytes FROM (
                SELECT user AS id FROM core_storage_usage WHERE user IS NOT NULL
                UNION SELECT owner FROM widgets_files WHERE owner IS NOT NULL
            ) LEFT JOIN (SELECT owner, size FROM widgets_files) ON owner = id GROUP BY id
        `)
        return Object.fromEntries(
            [...total.all(), ...owners.all()].map(({ entry, bytes }) => [entry, bytes])
        )
    })

/** The recounts that did not end well. A job that ended well has no row. */
const openRecounts = () =>
    withDatabase(database =>
        database
            .prepare("SELECT state, attempts, error FROM _jobs WHERE name = 'storage-recount'")
            .all()
    )

/** The log lines of the server since the start of this test. */
const testLog = () => serverLog().slice(logStart).split('\n')

/** The log line of each run of a recount that failed in this test, also of a job that ran again and passed. */
const failedRuns = () =>
    testLog().filter(
        line => line.includes('job_attempt_failed') && line.includes('storage-recount')
    )

/** Waits for the recounts, and fails with the error of each run that failed. */
async function recountsEndWell() {
    await server.jobs.idle()
    expect(failedRuns()).toEqual([])
    expect(openRecounts()).toEqual([])
}

async function recount() {
    await owner.connection.call('widgets.recount', { times: 1 })
    await recountsEndWell()
}

const burn = (steps: number) => `SELECT count(*) FROM (
    WITH RECURSIVE number(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM number WHERE n < ${steps}) SELECT n FROM number
)`
/** Statements for a trigger, about three times as long as the limit on a fast machine. Not longer: a busy one needs much more. */
const PAST_HOOK_LIMIT = burn(4_000_000) // 100 ms
const PAST_TRANSACTION_LIMIT = burn(40_000_000) // 1 s

/** The bytes of each counter, read with no wait. */
const countedBytes = () =>
    withDatabase(database => database.prepare('SELECT bytes FROM core_storage_usage').all()).map(
        row => row.bytes
    )

/** The counters that a recount corrected and stored. */
const correctedCounters = () =>
    withDatabase(
        database =>
            database.prepare('SELECT id FROM core_storage_usage WHERE recounted IS NOT NULL').all()
                .length
    )

const settled = async (write: Promise<unknown>) => {
    const [{ status }] = await Promise.allSettled([write])
    return status
}

/** `run` with a trigger on the counters: raw SQL is the one way to make a write of the server fail or wait. */
async function withTrigger(when: string, body: string, run: () => Promise<void>) {
    const trigger = `CREATE TRIGGER fault BEFORE UPDATE ON core_storage_usage WHEN ${when} BEGIN ${body}; END`
    withDatabase(database => database.exec(trigger))
    try {
        await run()
    } finally {
        withDatabase(database => database.exec('DROP TRIGGER fault'))
    }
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

    test('stay with the sender when the rules of the package control the owner', async () => {
        const DRAFTS = 'widgets/drafts'
        const id = newId()
        await insert(a, DRAFTS, { id, size: 7, owner: a.id })
        for (const owner of [b.id, null]) {
            const denied = { code: 'rule_denied' }
            const draft = { id: newId(), size: 7, owner }
            await expect(insert(a, DRAFTS, draft)).rejects.toMatchObject(denied)
            await expect(update(a, DRAFTS, id, { owner })).rejects.toMatchObject(denied)
        }
        expect(await counters()).toEqual({ '': 7, [a.id]: 7 })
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
        // The delete ends the session, and an open connection would print that as an error
        leaver.connection.close()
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

    test('passes exactly the bytes of the headroom that a client gets', async () => {
        await setUserLimit(9)
        await addFile(a, 4)
        const headroom = await a.connection.call('core.storageHeadroom', null)
        expect(headroom).toEqual({ limited: true, availableBytes: 5, scope: 'user' })
        await expect(addFile(a, 6)).rejects.toMatchObject(full('size', /^User/))
        await addFile(a, 5)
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

    test('beside writes, updates and deletes of two users, it loses nothing', async () => {
        await addFile(a, 1)
        await addFile(b, 1)
        setCounters(1000)
        const sizes = Array.from({ length: 15 }, (_, index) => index + 1)
        // On a busy server a write can be refused, so the rows that are stored are the measure. Each write is waited
        // for, also after a refusal.
        const workOf = (user: SignedInClient, other: SignedInClient) =>
            sizes.map(async size => {
                const file = fileOf(user, size)
                const statuses = [await settled(insert(user, FILES, file))]
                const larger = () => update(user, FILES, file.id, { size: size * 3 })
                const given = () => update(user, FILES, file.id, { owner: other.id })
                statuses.push(await settled(size % 2 === 0 ? larger() : given()))
                if (size % 3 === 0) statuses.push(await settled(remove(user, FILES, file.id)))
                return statuses
            })
        const [ofA, ofB, call] = await Promise.all([
            Promise.all(workOf(a, b)),
            Promise.all(workOf(b, a)),
            settled(owner.connection.call('widgets.recount', { times: 2 })),
        ])
        expect(call).toBe('fulfilled')
        await recountsEndWell()
        // With no write that passed, nothing raced the recounts
        expect(ofA.flat()).toContain('fulfilled')
        expect(ofB.flat()).toContain('fulfilled')
        expect(await counters()).toEqual(stored())
    })

    // It proves that the part of the users had its sums before the writes were sent, and that it was still open after
    // that. So a sum that is stored too late would lose the writes. The total is a later part: it can count them or not.
    test('writes that arrive while it holds the writer wait for it, and are not lost', async () => {
        await addFile(a, 1)
        await addFile(b, 1)
        setCounters(1000)
        // The answer of the call can come after the recount, so the test does not wait for it here
        const call = settled(owner.connection.call('widgets.recount', { times: 1, hold: true }))
        const isOpen = () => expect(testLog().join()).toContain('the recount is open')
        await vi.waitFor(isOpen, { interval: 1, timeout: 10_000 })
        const writes = [a, b].map(user =>
            Promise.all([2, 3, 4].map(size => settled(addFile(user, size))))
        )
        // The messages are sent, and the recount has not stored its sums
        await setImmediate()
        expect(correctedCounters()).toBe(0)
        for (const statuses of await Promise.all(writes)) expect(statuses).toContain('fulfilled')
        expect(await call).toBe('fulfilled')
        await recountsEndWell()
        // The first correction in the log is of the two users, with only the first file of each
        const [ofUsers] = testLog().filter(line => line.includes('the recount corrected counters'))
        expect(ofUsers.match(/counted\W+\d+/g)?.map(text => text.replace(/\D/g, ''))).toEqual([
            '1',
            '1',
        ])
        expect(await counters()).toEqual(stored())
    })

    test('a write that did not end in time leaves no file and no bytes, and counts one time when it is sent again', async () => {
        await addFile(a, 1)
        let write: Promise<string> | undefined
        await withTrigger('NEW.bytes - OLD.bytes = 7777', PAST_HOOK_LIMIT, async () => {
            write = settled(addFile(a, 7777))
            await untilPasses(() =>
                expect(testLog().join()).toContain('a hook did not end in time; its batch fails')
            )
            // The client sends the write again 1 s after the refusal. It cannot do so between here and the end of the
            // trigger, because no step there waits.
            expect(stored()).toEqual({ '': 1, [a.id]: 1 })
            expect(countedBytes()).toEqual([1, 1])
        })
        expect(await write).toBe('fulfilled')
        expect(await counters()).toEqual({ '': 7778, [a.id]: 7778 })
        expect(stored()).toEqual(await counters())
    })

    // The parts are transactions of their own, and the total is the last one
    test.each([
        ['is refused', "SELECT RAISE(ABORT, 'no total')", /no total/],
        // The server does not stop the statement at the 1 s of the transaction, so on a slow machine the 10 s of the
        // run can come first
        [
            'does not end in time',
            PAST_TRANSACTION_LIMIT,
            /in time|the transaction has ended|timeout: call/,
        ],
    ])('keeps the corrected owners when the total %s, and does the total again', async (_case, body, error) => {
        await addFile(a, 8)
        setCounters(1)
        await withTrigger('NEW.user IS NULL', body, async () => {
            await owner.connection.call('widgets.recount', { times: 1 })
            await server.jobs.idle()
            expect(openRecounts()).toEqual([
                { state: 'waiting', attempts: 1, error: expect.stringMatching(error) },
            ])
            expect(failedRuns()).toHaveLength(1)
            expect(await counters()).toEqual({ '': 1, [a.id]: 8 })
        })
        // The second run of a job comes 10 s after the first
        await server.clock.advance(11_000)
        await server.jobs.idle()
        expect(openRecounts()).toEqual([])
        expect(failedRuns()).toHaveLength(1)
        expect(await counters()).toEqual({ '': 8, [a.id]: 8 })
    })

    // A filter has at most 100 values
    test('has no limit of the number of owners', async () => {
        const users: { id: string }[] = []
        while (users.length < 120) users.push(await server.signIn())
        // The hooks of core after each new user are in the queue before the calls below
        await server.hooks.settled()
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

    // The last test of this server: the sessions end when the clock moves
    test('runs each day at 04:10 UTC', async () => {
        await addFile(a, 8)
        setCounters(1)
        const now = await server.clock.advance(0)
        const today = Math.floor(now / DAY) * DAY + 250 * MINUTE
        const next = today - now > 2 * MINUTE ? today : today + DAY
        // The clock also runs by itself, so not to the second
        await server.clock.advance(next - now - MINUTE)
        await server.jobs.idle()
        // A run that the clock went over on the way to the next day is another run
        setCounters(1)
        await server.jobs.idle()
        expect(countedBytes()).toEqual([1, 1])
        await server.clock.advance(MINUTE)
        await recountsEndWell()
        expect(countedBytes()).toEqual([8, 8])
    })
})

describe('with a number of bytes that is not exact', () => {
    // A limit would refuse these sizes. The sessions of the server before are over too.
    beforeAll(async () => {
        await stop()
        await start(0)
    })

    test('a user cannot stop the writes of the others', async () => {
        await addFile(a, MAX)
        await addFile(b, 5)
        await addFile(a, 5)
        expect(await counters()).toEqual({ '': MAX, [a.id]: MAX, [b.id]: 5 })
    })

    test('one write of many files stops at the largest number', async () => {
        await a.connection.write(
            [MAX, MAX, MAX].map(size => ({
                op: 'insert',
                collection: FILES,
                row: fileOf(a, size),
            })),
            { jsonFields: new Set() }
        )
        expect(await counters()).toEqual({ '': MAX, [a.id]: MAX })
    })

    test('the recount gives the largest number, and the others stay exact', async () => {
        for (const size of [MAX, MAX]) await addFile(a, size)
        await addFile(b, 5)
        await addNote(MAX)
        setCounters(1)
        await recount()
        expect(await counters()).toEqual({ '': MAX, [a.id]: MAX, [b.id]: 5 })
    })

    test('a new limit refuses the next file of a user at the largest number', async () => {
        const { id } = await addFile(a, MAX)
        await setUserLimit(100)
        // A full counter does not change, so no size is requested
        const text = /^User storage limit exceeded: 8\.0 PB used of 100 B limit, 0 B available$/
        await expect(addFile(a, 5)).rejects.toMatchObject(full('size', text))
        await remove(a, FILES, id)
        await addFile(a, 5)
    })

    test('the limit refuses a write when the sum is too large to read', async () => {
        await setUserLimit(100)
        await addFile(a, 5)
        withDatabase(database => {
            const sql = `INSERT INTO core_storage_usage (id, entry, package, user, bytes, _version, _seq)
                VALUES (?, ?, ?, ?, ?, 1, 1)`
            for (const pkg of ['x', 'y']) {
                database.prepare(sql).run(newId(), `${pkg}:${a.id}`, pkg, a.id, MAX)
            }
        })
        await expect(addFile(a, 1)).rejects.toMatchObject(full('size', /^User storage limit/))
        await addFile(b, 1)
    })
})
