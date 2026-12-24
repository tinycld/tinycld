import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { notificationId } from '@tinycld/core/server/internal/notify/request'
import { denied, insert } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    connectAs,
    isLimitOfTime,
    settleJobs,
    startWithJobs,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// The delivery in a real server, for a package that has its own jobs. A package cannot import core before G25 closes, so
// `widgets` gets the functions of core through a global: the packages of an app share the globals.
//
// Each test asks only about its own notifications, by their title or their id. No test depends on the speed of the machine:
// the limits of time are off, and a test about a limit says itself when the limit ends.

/** More users than two jobs can have. */
const CROWD = 90
/** More devices than the sends that one call can have open. */
const CROWD_DEVICES = 20
/** The most that a user can have. */
const MOST_DEVICES = 20
const PUSH = 'widgets.notify.push'
const MINUTE = 60_000

/**
 * The limits of time of the server code. A busy machine can pass the normal ones, and then the server refuses a write or
 * runs a job again. A test that is not about them has limits that it cannot reach.
 */
const NO_LIMITS = {
    HOOK_LIMIT_MS: 60 * MINUTE,
    BEFORE_COMMIT_LIMIT_MS: 60 * MINUTE,
    TRANSACTION_HOOK_LIMIT_MS: 60 * MINUTE,
    GUARD_LIMIT_MS: 60 * MINUTE,
    TRANSACTION_LIMIT_MS: 60 * MINUTE,
    SHARED_TURN_LIMIT_MS: 60 * MINUTE,
    CALL_LIMIT_MS: 60 * MINUTE,
    RUNTIME_LOAD_LIMIT_MS: 60 * MINUTE,
    RUNTIME_QUEUE_WAIT_MS: 60 * MINUTE,
    // The second run of a job must not start before the test moves the clock
    JOB_RETRY_BASE_MS: MINUTE,
}

const PROBE = `
import { routes } from 'ferrobase:server'
import { bindNotifications, isMuted } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'

// The limit that core has for a push is a timer of some seconds. Here it ends only when a test says so
const startTimer = globalThis.setTimeout
const limits = []
globalThis.setTimeout = (run, ms, ...args) => {
    if (ms < 1000) return startTimer(run, ms, ...args)
    limits.push({ run, ms })
    return startTimer(run, ${60 * MINUTE}, ...args)
}
// Ferrobase ends a job after this time by default, so a limit of core that is not shorter never comes
const JOB_LIMIT_MS = 10_000
const endLimits = () => {
    for (const { run, ms } of limits.splice(0)) if (ms < JOB_LIMIT_MS) run()
}

globalThis.coreNotify = { bindNotifications, isMuted, provideNotificationKinds, endLimits }

routes.post('/administrators', async request => {
    const { title } = await request.json()
    await notifyAdministrators({ type: 'core.web_form.delivery_failed', title })
    return Response.json({})
}, { public: true })
`

const SCHEMA = `
import { and, collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    notes: collection({
        fields: { title: text(), reader: relation('users') },
        rules: { read: row => and(eq(row.reader, user.id)) },
    }),
})
`

const SERVER = `
import { can, hooks, jobs, kv, log, newId, push, routes } from 'ferrobase:server'
const { bindNotifications, isMuted, provideNotificationKinds, endLimits } = globalThis.coreNotify

provideNotificationKinds('widgets', [
    {
        type: 'widgets_shared',
        package: 'widgets',
        access: 'record',
        isMutable: true,
        canRead: async (reader, { id }, db) => {
            // Until the server ends the transaction at its limit
            const isEndless = (await kv.get('mode')) === 'endless-access'
            while (isEndless) await db.get('widgets/notes', id)
            return (await db.get('widgets/notes', id)) !== null && can(reader, 'read', 'widgets/notes', { id })
        },
    },
    { type: 'widgets_ready', package: 'widgets', access: 'self', isMutable: true },
    { type: 'widgets_failed', package: 'widgets', access: 'administrators', isMutable: true },
    {
        type: 'widgets_breaks',
        package: 'widgets',
        access: 'record',
        isMutable: true,
        // The record names the user for whom the answer is an error
        canRead: async (reader, { id }) => {
            if (reader.id === id) throw new Error('no answer')
            return true
        },
    },
])

// The capture of the test server takes each push, so the failures of a service are here
const refusal = (code, message) => Object.assign(new Error(message), { code })
const answers = {
    down: () => ({ sent: 0, failed: 2, disabled: 0 }),
    half: () => ({ sent: 1, failed: 1, disabled: 0 }),
    error: () => { throw refusal('unavailable_here', 'no devices now') },
    limited: () => { throw refusal('rate_limited', 'too many') },
    invalid: () => { throw refusal('invalid_request', 'bad') },
    // The device has the push, and the limit of core ends before the answer. The answer knows nothing of the device
    late: async options => {
        await push.send(options)
        endLimits()
        return answers.down()
    },
}
const service = {
    async send(options) {
        const mode = await kv.get('mode')
        // Not \`newId\`: in a later run of a job it gives the ids of the first run again
        await kv.set('sends:' + options.data.notification_id + ':' + crypto.randomUUID(), true)
        // The mode is of each user, or of one: 'down:<id>'
        const [name, only = options.users[0]] = (mode ?? '').split(':')
        return name === '' || only !== options.users[0] ? push.send(options) : answers[name](options)
    },
}

let enqueued = 0
const countedJobs = {
    define: (...args) => jobs.define(...args),
    enqueue: (...args) => {
        enqueued += 1
        return jobs.enqueue(...args)
    },
}
/** A hook has a short time, so it must make some jobs and do no other work. The log says how many. */
const logJobs = async (title, run) => {
    enqueued = 0
    await run()
    log.info('widgets.test', 'the jobs of the hook: ' + enqueued + ' for ' + title)
}
const { notifyUsers, notifyAdministrators, withdrawNotifications } = bindNotifications({ jobs: countedJobs, log, newId, push: service }, 'widgets')

const ofNote = id => ({ collection: 'widgets/notes', id })
const shared = note => ({ type: 'widgets_shared', title: note.title, body: 'Body of ' + note.title, path: '/a/widgets/' + note.id, record: ofNote(note.id) })

hooks.before('widgets/notes', 'create', async ({ record }) => {
    if (record.title.startsWith('before')) await notifyUsers([record.reader], { type: 'widgets_ready', title: record.title })
})
hooks.beforeCommit('widgets/notes', async ({ changes }) => {
    for (const { operation, id, record, old } of changes) {
        if (operation === 'create' && record.title.startsWith('hook')) await notifyUsers([record.reader], shared(record))
        if (operation === 'create' && record.title.startsWith('admins')) await notifyAdministrators({ type: 'widgets_failed', title: record.title })
        if (operation === 'create' && record.title.startsWith('crowd')) {
            const users = Array.from({ length: 1000 }, () => newId())
            await logJobs(record.title, () => notifyUsers([record.reader, ...users], shared(record)))
        }
        if (operation === 'delete') await logJobs('delete ' + id, () => withdrawNotifications(ofNote(id)))
        if (operation === 'update' && old.reader !== null && old.reader !== record.reader) {
            await withdrawNotifications(ofNote(id), [old.reader])
        }
    }
})

// A later Ferrobase runs an after hook again for the same commit
hooks.after('widgets/notes', 'create', async ({ record }) => {
    if (!record.title.startsWith('after')) return
    const key = 'note:' + record.id + ':' + record._version
    for (let run = 0; run < 2; run += 1) await notifyUsers([record.reader], shared(record), { key })
})

jobs.define('in-a-job', async ({ payload, db }) => {
    await db.transaction(async () => {
        await notifyUsers([payload.user], { type: 'widgets_ready', title: 'From a job' })
        if (payload.isBroken) throw new Error('the job fails')
    })
}, { attempts: 1 })

const answer = run => async (request, ctx) => {
    try {
        return Response.json((await run(await request.json(), ctx.admin.db)) ?? {})
    } catch (error) {
        return Response.json({ error: error.message }, { status: 400 })
    }
}
const post = (path, run) => routes.post(path, answer(run), { public: true })

post('/notify', ({ users, request, options }) => notifyUsers(users, request, options))
post('/enqueue', async ({ name, payload }) => void (await jobs.enqueue(name, payload)))
post('/create', ({ address, record }, db) => db.create(address, record))
post('/update', ({ address, id, set }, db) => db.update(address, id, set))
post('/delete', ({ address, id }, db) => db.delete(address, id))
post('/rows', ({ where }, db) => db.find('core/notifications', { where }))
post('/find', ({ address, where }, db) => db.find(address, { where }))
post('/muted', async ({ user, type }, db) => ({ isMuted: await isMuted(db, user, type) }))
post('/mode', async ({ mode }) => void (mode === null ? await kv.delete('mode') : await kv.set('mode', mode)))
post('/sends', async ({ id }) => (await kv.list({ prefix: 'sends:' + id + ':' })).length)
post('/note-that-fails', (record, db) => db.transaction(async tx => {
    await tx.create('widgets/notes', record)
    throw new Error('rolled back')
}))
`

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async () => {})
`

type User = Pick<SignedIn, 'id'>
interface Notification {
    id: string
    user: string
    title: string
    type: string
    package: string
    is_read: boolean
}
interface Push {
    user: string
    payload: { android: { collapse_key: string }; data: Record<string, string> }
}

let app: ScratchApp
let server: TestServer
let directory: string
/** The user with an account whose rows the test copies. It gets no notification. */
let original: SignedIn
let owner: User
let admin: User
let member: User
let reader: User
let stranger: User
let disabledAdmin: User

// Vitest does not stop a test that passed its time: the test goes on beside the next one. So each step of a test asks
// first if the test still has time.
const timeOf = new AsyncLocalStorage<AbortSignal>()
const checkTime = () => timeOf.getStore()?.throwIfAborted()
const openRequests = new Set<Promise<unknown>>()
async function ask<Result>(request: () => Promise<Result>): Promise<Result> {
    checkTime()
    const answer = request()
    openRequests.add(answer)
    try {
        return await answer
    } finally {
        openRequests.delete(answer)
    }
}

/** The database file. A write there passes no rule and no hook. */
function withDatabase<Result>(run: (database: DatabaseSync) => Result): Result {
    checkTime()
    const [path = ''] = globSync(join(directory, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        return run(database)
    } finally {
        database.close()
    }
}

/**
 * Copies of the row of a user, past the server: a sign-in makes the hash of a password, and many of them take more time
 * than a test has. Only the rows are there, not the accounts.
 */
const copyUsers = (role: string, count: number, disabled = 0): User[] =>
    withDatabase(database => {
        // A trigger of `users` asks the server with it if its sign-in system writes the row
        database.function('ferrobase_auth_scope', () => 1)
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM users WHERE false; BEGIN IMMEDIATE')
        database.prepare('INSERT INTO one SELECT * FROM users WHERE id = ?').run(original.id)
        database.prepare('UPDATE one SET role = ?, disabled = ?').run(role, disabled)
        const users = Array.from({ length: count }, () => ({ id: newId() }))
        for (const { id } of users) {
            database.prepare('UPDATE one SET id = ?').run(id)
            database.exec('INSERT INTO users SELECT * FROM one')
        }
        database.exec('COMMIT')
        return users
    })

/** Copies of the device of `original`, for each of the users. */
const copyDevices = (users: User[], count: number) =>
    withDatabase(database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM _push_devices WHERE false')
        database.exec('BEGIN IMMEDIATE')
        database
            .prepare('INSERT INTO one SELECT * FROM _push_devices WHERE user = ?')
            .run(original.id)
        for (const user of users) {
            for (let made = 0; made < count; made += 1) {
                const id = newId()
                // Two devices cannot have one token
                database.prepare('UPDATE one SET id = ?, user = ?, token = ?').run(id, user.id, id)
                database.exec('INSERT INTO _push_devices SELECT * FROM one')
            }
        }
        database.exec('COMMIT')
    })

const copyNotification = (row: Notification, count: number) =>
    withDatabase(database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM core_notifications WHERE false')
        database.exec('BEGIN IMMEDIATE')
        database
            .prepare('INSERT INTO one SELECT * FROM core_notifications WHERE id = ?')
            .run(row.id)
        const change = database.prepare('UPDATE one SET id = ?')
        const copy = database.prepare('INSERT INTO core_notifications SELECT * FROM one')
        for (let made = 0; made < count; made += 1) {
            change.run(newId())
            copy.run()
        }
        database.exec('COMMIT')
    })

async function addDevice(user: SignedIn) {
    const answer = await ask(() =>
        user.fetch('/api/push/devices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                platform: 'android',
                environment: 'production',
                bundle: 'org.example.app',
                token: user.id,
            }),
        })
    )
    expect(answer.ok, await answer.text()).toBe(true)
}

async function post<Result = object>(path: string, body: object = {}): Promise<Result> {
    const send = () => server.fetch(`/api/${path}`, { method: 'POST', body: JSON.stringify(body) })
    const answer = await ask(send)
    const text = await answer.text()
    if (!answer.ok) throw new Error(text)
    return JSON.parse(text)
}

let logStart = 0
/** The log of the server since the start of this test. */
const testLog = () => logOf(directory).slice(logStart)
const failedRuns = () =>
    testLog()
        .split('\n')
        .filter(line => line.includes('job_attempt_failed'))

const advance = (ms: number) => ask(() => server.clock.advance(ms))
/** Each job that is due ran one time. For the state between two tries of a job, and before the clean-up. */
async function idle() {
    await ask(() => server.hooks.settled())
    await ask(() => server.jobs.idle())
}

/** The jobs with no `delay` are done. `expected` is a text of the errors that a test makes on purpose. */
async function settle(expected?: string) {
    await ask(() => settleJobs(server, { expected }))
    if (hasLimit) return
    // `settleJobs` permits the errors of a busy machine. Here each limit is off, so one of them is a missing `await`
    const defect = failedRuns().find(isLimitOfTime)
    if (defect !== undefined) throw new Error(defect)
}

/** No job waits, also no push with a `delay`, for which `settleJobs` does not wait. */
async function jobsDone(expected?: string) {
    await settle(expected)
    for (let next = nextRun(); next !== undefined; next = nextRun()) {
        await advance(Math.max(0, next - (await advance(0))))
        await settle(expected)
    }
}

const waitingJobs = () =>
    withDatabase(database =>
        database
            .prepare("SELECT name, payload, run_at FROM _jobs WHERE state = 'waiting' ORDER BY id")
            .all()
            .map(row => ({
                name: String(row.name),
                payload: String(row.payload),
                run_at: Number(row.run_at),
            }))
    )
/** `beforeEach` took the jobs of the earlier tests away, so each one here is of this test. */
function nextRun(): number | undefined {
    const times = waitingJobs().map(({ run_at }) => run_at)
    return times.length === 0 ? undefined : Math.min(...times)
}
const waitingPushes = (rows: Notification[]) =>
    waitingJobs().filter(
        ({ name, payload }) => name === PUSH && rows.some(({ id }) => payload.includes(id))
    )

const rowsOf = (user: User) =>
    post<Notification[]>('widgets/rows', { where: { user: { _eq: user.id } } })
const titled = (title: string, user: User) =>
    post<Notification[]>('widgets/rows', {
        where: { title: { _eq: title }, user: { _eq: user.id } },
    })

function pushes(): Push[] {
    checkTime()
    const files = globSync(join(directory, '*/*/captured-push.jsonl'))
    const lines = files.flatMap(file => readFileSync(file, 'utf8').split('\n').filter(Boolean))
    return lines.map(line => JSON.parse(line) as Push)
}
/** The pushes that a device got for this notification. */
const pushesOf = ({ id }: { id: string }) =>
    pushes().filter(({ payload }) => payload.data.notification_id === id)
/** The sends of core for this notification, also those that the service refused. */
const sendsOf = ({ id }: { id: string }) => post<number>('widgets/sends', { id })

const makeNote = (title: string, user: User | null) =>
    post<{ id: string; title: string }>('widgets/create', {
        address: 'widgets/notes',
        record: { title, reader: user?.id ?? null },
    })
const about = (note: { id: string; title: string }) => ({
    type: 'widgets_shared',
    title: note.title,
    record: { collection: 'widgets/notes', id: note.id },
})
const ready = (title: string) => ({ type: 'widgets_ready', title })
const send = (users: string[], request: object, options?: object) =>
    post('widgets/notify', { users, request, options })
const enqueue = (name: string, payload: object) => post('widgets/enqueue', { name, payload })
const setMode = (mode: string | null) => post('widgets/mode', { mode })

/** Whether the server has a limit of time that a test can reach. */
let hasLimit = false
async function start(limits: Partial<typeof NO_LIMITS> = {}) {
    hasLimit = Object.keys(limits).length > 0
    // `startWithJobs` makes the directory of the server here: the files of the push and the jobs are in it
    vi.stubEnv('TMPDIR', directory)
    // Without it, a test server writes only the warnings
    vi.stubEnv('RUST_LOG', 'info')
    for (const [name, value] of Object.entries({ ...NO_LIMITS, ...limits })) {
        vi.stubEnv(`FERROBASE_SERVER_CODE_${name}`, String(value))
    }
    try {
        server = await startWithJobs(() =>
            startWithLog(directory, binary => startServer({ app: app.dir, binary, env: 'test' }))
        )
    } finally {
        vi.unstubAllEnvs()
    }
    original = await server.signIn({ role: 'member' })
    await addDevice(original)
    ;[owner] = copyUsers('owner', 1)
    ;[admin] = copyUsers('admin', 1)
    ;[disabledAdmin] = copyUsers('admin', 1, 1)
    ;[member, reader, stranger] = copyUsers('member', 3)
    copyDevices([reader, stranger], 1)
}

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-notify-'))
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    const core = join(app.dir, 'packages/core')
    writeFileSync(join(core, 'seed.ts'), SEED)
    writeFileSync(join(core, 'server/internal/notify/probe.ts'), PROBE)
    appendFileSync(join(core, 'server/index.ts'), "import './internal/notify/probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    await start()
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

aroundEach((runTest, { signal }) => timeOf.run(signal, runTest))

// Nothing of an earlier test runs in the next one, also when the earlier one failed or passed its time: the jobs that are
// due end here, and those that wait for a later time or have no more tries go away.
beforeEach(async () => {
    await Promise.allSettled(openRequests)
    await setMode(null)
    let removed: number | bigint
    do {
        await idle()
        removed = withDatabase(
            database => database.prepare("DELETE FROM _jobs WHERE state <> 'running'").run().changes
        )
    } while (removed > 0)
    logStart = logOf(directory).length
})

// The first tests, because they need a clock that did not move: at this pin a hook does not see the new time, and it gives
// the withdraw the time of now.
describe('withdraw', () => {
    test('the rows of a user who loses the access, and no push after it', async () => {
        const note = await makeNote('Withdrawn', reader)
        await send([reader.id], about(note))
        await jobsDone()
        const [row] = await titled('Withdrawn', reader)
        expect(pushesOf(row)).toHaveLength(1)
        await post('widgets/update', {
            address: 'widgets/notes',
            id: note.id,
            set: { reader: stranger.id },
        })
        await jobsDone()
        expect(await titled('Withdrawn', reader)).toEqual([])
        await enqueue(PUSH, { ids: [row.id], until: Date.now() + 60 * MINUTE })
        await jobsDone()
        expect(pushesOf(row)).toHaveLength(1)
        expect(await sendsOf(row)).toBe(1)
    })

    test('all rows of a record that is gone, also when the job comes after it', async () => {
        const note = await makeNote('Deleted', reader)
        await send([reader.id], about(note))
        await jobsDone()
        expect(await titled('Deleted', reader)).toHaveLength(1)
        const other = await makeNote('Not deleted', reader)
        await send([reader.id], about(other))
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await send([reader.id], about(note))
        await jobsDone()
        expect(await titled('Deleted', reader)).toEqual([])
        expect(await titled('Not deleted', reader)).toHaveLength(1)
    })

    test('a record with 5,000 notifications can go away', async () => {
        const note = await makeNote('Very known', stranger)
        await send([stranger.id], about(note))
        await jobsDone()
        const [row] = await titled('Very known', stranger)
        copyNotification(row, 4999)
        expect(await titled('Very known', stranger)).toHaveLength(5000)
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await jobsDone()
        expect(await titled('Very known', stranger)).toEqual([])
        // A hook has 100 ms, and the delete of these rows needs more
        expect(testLog()).toContain(`the jobs of the hook: 1 for delete ${note.id}`)
    })

    test('two withdraws of one record at one time do not fail', async () => {
        const note = await makeNote('Two times', stranger)
        await send([stranger.id], about(note))
        await jobsDone()
        const [row] = await titled('Two times', stranger)
        copyNotification(row, 1999)
        const record = { collection: 'widgets/notes', id: note.id }
        const payload = { record, userIds: null, until: Date.now() }
        await Promise.all([
            enqueue('widgets.notify.withdraw', payload),
            enqueue('widgets.notify.withdraw', payload),
        ])
        await jobsDone()
        expect(await titled('Two times', stranger)).toEqual([])
    })

    test('the row of a later job stays', async () => {
        const note = await makeNote('Back again', reader)
        const until = Date.now()
        await vi.waitUntil(() => Date.now() > until)
        await send([reader.id], about(note))
        await jobsDone()
        const record = { collection: 'widgets/notes', id: note.id }
        await enqueue('widgets.notify.withdraw', { record, userIds: [reader.id], until })
        await jobsDone()
        expect(await titled('Back again', reader)).toHaveLength(1)
    })
})

describe('the access', () => {
    test('a reader of the record gets a row and a push', async () => {
        const note = await makeNote('A plan', reader)
        await send([reader.id, reader.id], { ...about(note), path: '/a/widgets/1', body: 'Text' })
        await jobsDone()
        const found = await titled('A plan', reader)
        expect(found).toEqual([
            expect.objectContaining({
                type: 'widgets_shared',
                package: 'widgets',
                body: 'Text',
                path: '/a/widgets/1',
                record_collection: 'widgets/notes',
                record_id: note.id,
                is_read: false,
                is_dismissed: false,
            }),
        ])
        const [row] = found
        const sent = pushesOf(row)
        expect(sent).toHaveLength(1)
        expect(sent[0].payload).toMatchObject({
            notification: { title: 'A plan', body: 'Text' },
            data: { path: '/a/widgets/1', user: reader.id },
            android: { collapse_key: row.id },
        })
    })

    test('a user without access gets nothing, and no log has the text', async () => {
        const note = await makeNote('Secret plan', reader)
        await send([stranger.id], about(note))
        await jobsDone()
        expect(await titled('Secret plan', stranger)).toEqual([])
        expect(JSON.stringify(pushes())).not.toContain('Secret plan')
        expect(testLog()).toContain(stranger.id)
        expect(testLog()).not.toContain('Secret plan')
    })

    test('a disabled and an unknown user get nothing', async () => {
        const unknown = { id: newId() }
        await send([disabledAdmin.id, unknown.id], ready('For nobody'))
        await jobsDone()
        expect(await titled('For nobody', disabledAdmin)).toEqual([])
        expect(await titled('For nobody', unknown)).toEqual([])
    })

    test('a deleted user gets nothing more, and a mention keeps the person', async () => {
        const manager = await ask(() => server.signIn({ role: 'owner' }))
        const leaver = await ask(() => server.signIn({ role: 'member' }))
        const change = async (request: { method: string; body?: string }) => {
            const answer = await ask(() =>
                manager.fetch(`/api/auth/admin/users/${leaver.id}`, {
                    ...request,
                    headers: { 'Content-Type': 'application/json' },
                })
            )
            expect(answer.ok, await answer.text()).toBe(true)
        }
        const find = (address: string, where: object) =>
            post<object[]>('widgets/find', { address, where })
        const pushesToLeaver = () => pushes().filter(({ user }) => user === leaver.id)
        await change({ method: 'PATCH', body: JSON.stringify({ name: 'Ann Leaver' }) })
        copyDevices([leaver], 1)
        await send([leaver.id], ready('Not read'))
        await send([leaver.id], ready('Read'))
        await jobsDone()
        const [read] = await titled('Read', leaver)
        await post('widgets/update', {
            address: 'core/notifications',
            id: read.id,
            set: { is_read: true },
        })
        await post('widgets/create', {
            address: 'core/comment_mentions',
            record: {
                comment_collection: 'widgets/comments',
                comment_id: 'c1',
                target_collection: 'widgets/notes',
                target_id: 'n1',
                mentioned_user: leaver.id,
                created_at: Date.now(),
            },
        })
        expect(pushesToLeaver()).toHaveLength(2)

        await change({ method: 'DELETE' })
        await send([leaver.id], ready('Too late'))
        await jobsDone()
        const before = await rowsOf(leaver)
        expect(before.map(({ title }) => title)).toEqual(['Read'])
        expect(pushesToLeaver()).toHaveLength(2)
        expect(await find('core/comment_mentions', { mentioned_user: { _eq: leaver.id } })).toEqual(
            [expect.objectContaining({ comment_id: 'c1' })]
        )
        expect(await find('users', { id: { _eq: leaver.id } })).toEqual([
            expect.objectContaining({ name: 'Ann Leaver', deleted: true }),
        ])

        // The hook runs again for the same row. The late row shows that it did
        await post('widgets/create', {
            address: 'core/notifications',
            record: {
                user: leaver.id,
                package: 'widgets',
                type: 'widgets_ready',
                title: 'Late',
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        })
        for (const avatar_emoji of ['a', 'b']) {
            await post('widgets/update', { address: 'users', id: leaver.id, set: { avatar_emoji } })
        }
        await jobsDone()
        expect(await rowsOf(leaver)).toEqual(before)
        expect(pushesToLeaver()).toHaveLength(2)
        expect(
            await find('core/comment_mentions', { mentioned_user: { _eq: leaver.id } })
        ).toHaveLength(1)
    })

    test('the push asks for the access again', async () => {
        // As when the user lost the access and the package did not withdraw the row
        const note = await makeNote('Not for you now', reader)
        const row = await post<{ id: string }>('widgets/create', {
            address: 'core/notifications',
            record: {
                user: stranger.id,
                package: 'widgets',
                type: 'widgets_shared',
                title: note.title,
                record_collection: 'widgets/notes',
                record_id: note.id,
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        })
        const push = async () => {
            await enqueue(PUSH, { ids: [row.id], until: (await advance(0)) + 60 * MINUTE })
            await jobsDone()
            return pushesOf(row).length
        }
        expect(await push()).toBe(0)
        await post('widgets/update', {
            address: 'widgets/notes',
            id: note.id,
            set: { reader: stranger.id },
        })
        expect(await push()).toBe(1)
    })
})

describe('one time for each user', () => {
    const count = async (title: string) => {
        const rows = await titled(title, reader)
        return { rows: rows.length, pushes: rows.flatMap(pushesOf).length }
    }

    test('a job that runs again writes no second row and sends no second push', async () => {
        const payload = { key: newId(), userIds: [reader.id], group: 0, request: ready('Again') }
        for (let run = 0; run < 2; run += 1) {
            await enqueue('widgets.notify.deliver', payload)
            await jobsDone()
        }
        expect(await count('Again')).toEqual({ rows: 1, pushes: 1 })
    })

    test('two calls with one key give one, and with no key two', async () => {
        const key = `test:${newId()}`
        await send([reader.id], ready('With a key'), { key })
        await send([reader.id, member.id], ready('With a key'), { key })
        await send([reader.id], ready('With no key'))
        await send([reader.id], ready('With no key'))
        await jobsDone()
        expect(await count('With a key')).toEqual({ rows: 1, pushes: 1 })
        expect(await titled('With a key', member)).toHaveLength(1)
        expect(await count('With no key')).toEqual({ rows: 2, pushes: 2 })
    })

    test('one event with two types gives one of each', async () => {
        const key = `test:${newId()}`
        const note = await makeNote('Two types', reader)
        for (let run = 0; run < 2; run += 1) {
            await send([reader.id], ready('Two types'), { key })
            await send([reader.id], about(note), { key })
        }
        await jobsDone()
        expect(await count('Two types')).toEqual({ rows: 2, pushes: 2 })
    })

    test('no other user can take the place of a notification', async () => {
        const key = `test:${newId()}`
        const id = await notificationId('widgets', key, 'widgets_ready', reader.id)
        // A new session, because an earlier test can move the clock past the end of one
        const thief = await ask(() => server.signIn({ role: 'member' }))
        const connection = await connectAs(server, thief)
        const row = { id, user: thief.id, type: 'x', package: 'x', title: 'x' }
        const stolen = { ...row, is_read: false, is_dismissed: false, created_at: 1 }
        try {
            await expect(
                insert({ id: thief.id, connection }, 'core/notifications', stolen)
            ).rejects.toMatchObject(denied)
        } finally {
            connection.close()
        }
        await send([reader.id], ready('Not taken'), { key })
        await jobsDone()
        const [found] = await titled('Not taken', reader)
        expect(found.id).toBe(id)
    })

    test('an after hook that runs two times', async () => {
        await makeNote('after a create', reader)
        await jobsDone()
        expect(await count('after a create')).toEqual({ rows: 1, pushes: 1 })
    })
})

describe('the transaction of the caller', () => {
    test('a hook sends after the commit', async () => {
        await makeNote('hook of a create', reader)
        await jobsDone()
        expect(await titled('hook of a create', reader)).toHaveLength(1)
        await makeNote('before a create', reader)
        await jobsDone()
        expect(await titled('before a create', reader)).toHaveLength(1)
    })

    test('a hook sends to the administrators', async () => {
        await makeNote('admins of a create', member)
        await jobsDone()
        expect(await titled('admins of a create', owner)).toHaveLength(1)
        expect(await titled('admins of a create', admin)).toHaveLength(1)
        expect(await titled('admins of a create', member)).toEqual([])
    })

    test('a hook sends to 1,001 users', async () => {
        await makeNote('crowd of a create', reader)
        await jobsDone()
        expect(await titled('crowd of a create', reader)).toHaveLength(1)
        // All of these hooks have 100 ms together. One job has 40 users
        expect(testLog()).toContain('the jobs of the hook: 26 for crowd of a create')
    })

    test('a write that rolls back sends nothing', async () => {
        const record = { title: 'hook that rolls back', reader: reader.id }
        await expect(post('widgets/note-that-fails', record)).rejects.toThrow('rolled back')
        await jobsDone()
        expect(await titled('hook that rolls back', reader)).toEqual([])
    })

    test('a transaction of a job sends, or not', async () => {
        await enqueue('in-a-job', { user: reader.id })
        await enqueue('in-a-job', { user: stranger.id, isBroken: true })
        await jobsDone('the job fails')
        expect(await titled('From a job', reader)).toHaveLength(1)
        expect(await titled('From a job', stranger)).toEqual([])
    })

    test('a wrong request throws at once', async () => {
        await expect(send([reader.id], { type: 'automation', title: 'x' })).rejects.toThrow(
            /'automation'/
        )
    })
})

describe('the switches', () => {
    const TYPE = 'core.web_form.delivery_failed'

    test('administrators are the owner and the active admins', async () => {
        await post('core/administrators', { title: 'To the administrators' })
        await jobsDone()
        const found = [expect.objectContaining({ type: TYPE })]
        expect(await titled('To the administrators', owner)).toEqual(found)
        expect(await titled('To the administrators', admin)).toEqual(found)
        expect(await titled('To the administrators', member)).toEqual([])
        expect(await titled('To the administrators', disabledAdmin)).toEqual([])
    })

    test('an empty list of users is no error', async () => {
        await send([], ready('For nobody'))
        await jobsDone()
    })

    test('a type that one admin switched off still reaches the other', async () => {
        const [quiet] = copyUsers('admin', 1)
        await post('widgets/create', {
            address: 'core/user_preferences',
            record: {
                app: 'notifications',
                name: 'preferences',
                user: quiet.id,
                value: { [TYPE]: false },
            },
        })
        await post('core/administrators', { title: 'Not to each admin' })
        await jobsDone()
        expect(await titled('Not to each admin', admin)).toHaveLength(1)
        expect(await titled('Not to each admin', quiet)).toEqual([])
        const isMuted = (user: User, type: string) => post('widgets/muted', { user: user.id, type })
        expect(await isMuted(quiet, TYPE)).toEqual({ isMuted: true })
        expect(await isMuted(quiet, 'automation')).toEqual({ isMuted: false })
        expect(await isMuted(admin, TYPE)).toEqual({ isMuted: false })
    })
})

test('each user of a crowd gets one row and one push', async () => {
    const guests = copyUsers('guest', CROWD)
    const [first, last] = [guests.slice(0, CROWD_DEVICES), guests.slice(-1)]
    copyDevices([...first, ...last], 1)
    const ids = guests.map(({ id }) => id)
    await send(ids, ready('For all'))
    await settle()
    const rows = await post<Notification[]>('widgets/rows', {
        where: { title: { _eq: 'For all' } },
    })
    expect(rows.map(({ user }) => user).sort()).toEqual([...ids].sort())
    const usersWithPush = (users: User[]) =>
        rows
            .filter(({ user }) => users.some(({ id }) => id === user))
            .flatMap(pushesOf)
            .map(({ user }) => user)
            .sort()
    const sorted = (users: User[]) => users.map(({ id }) => id).sort()
    expect(usersWithPush(first)).toEqual(sorted(first))
    // The pushes of the later groups start later
    await jobsDone()
    expect(usersWithPush(guests)).toEqual(sorted([...first, ...last]))
})

describe('a push that fails', () => {
    const NO_DEVICE = 'no device of the user got the push'

    test.each([
        ['down', NO_DEVICE],
        ['error', 'no devices now'],
    ])('tries again after: %s', async (mode, failure) => {
        await setMode(mode)
        await send([reader.id], ready(`Service ${mode}`))
        // Between two tries: the push waits for the second one
        await idle()
        const rows = await titled(`Service ${mode}`, reader)
        expect(rows).toHaveLength(1)
        expect(rows.flatMap(pushesOf)).toEqual([])
        expect(waitingPushes(rows)).toHaveLength(1)
        await setMode(null)
        await jobsDone(failure)
        expect(rows.flatMap(pushesOf)).toHaveLength(1)
        expect(await sendsOf(rows[0])).toBe(2)
    })

    test('the push of one user fails, and the others get theirs one time', async () => {
        await setMode(`down:${stranger.id}`)
        await send([reader.id, stranger.id], ready('One is down'))
        await settle(NO_DEVICE)
        const [good] = await titled('One is down', reader)
        const [bad] = await titled('One is down', stranger)
        expect([pushesOf(good).length, pushesOf(bad).length]).toEqual([1, 0])
        await setMode(null)
        await jobsDone(NO_DEVICE)
        expect([pushesOf(good).length, pushesOf(bad).length]).toEqual([1, 1])
        expect(await sendsOf(good)).toBe(1)
    })

    test('no answer about the access of one user, and the others get a row', async () => {
        const record = { collection: 'widgets/notes', id: stranger.id }
        await send([reader.id, stranger.id], { type: 'widgets_breaks', title: 'Breaks', record })
        // Between two tries: the first one is of the group, and it failed
        await idle()
        expect(await titled('Breaks', reader)).toEqual([])
        // Also through the later runs of the one that has no answer, until its last one
        await jobsDone('no answer')
        const rows = await titled('Breaks', reader)
        expect(rows).toHaveLength(1)
        expect(rows.flatMap(pushesOf)).toHaveLength(1)
        expect(await titled('Breaks', stranger)).toEqual([])
    })

    test.each(['half', 'invalid'])('does not try again after: %s', async mode => {
        await setMode(mode)
        await send([reader.id], ready(`Service ${mode}`))
        await settle()
        const rows = await titled(`Service ${mode}`, reader)
        expect(rows).toHaveLength(1)
        expect(waitingPushes(rows)).toEqual([])
        expect(await sendsOf(rows[0])).toBe(1)
    })

    // The server sends to at most 600 devices in a minute, and this user has 20
    test('waits when the server sends too many, and then sends the rest', async () => {
        const [busy] = copyUsers('member', 1)
        copyDevices([busy], MOST_DEVICES)
        // The minute of the earlier tests ends
        await advance(2 * MINUTE)
        await send([busy.id], ready('Many'))
        await settle()
        const [row] = await titled('Many', busy)
        copyNotification(row, 30)
        const rows = await titled('Many', busy)
        const copies = rows.map(({ id }) => id).filter(id => id !== row.id)
        const until = (await advance(0)) + 60 * MINUTE
        // As core does it: 8 notifications for each job
        for (let start = 0; start < copies.length; start += 8) {
            await enqueue(PUSH, { ids: copies.slice(start, start + 8), until })
        }
        await settle()
        const pushed = () => rows.filter(one => pushesOf(one).length === MOST_DEVICES).length
        expect(pushed()).toBe(30)
        expect(waitingPushes(rows)).toHaveLength(1)
        await jobsDone()
        expect(pushed()).toBe(31)
    })

    test('stops to wait after one hour', async () => {
        await setMode('limited')
        await send([reader.id], ready('Old news'))
        await settle()
        const rows = await titled('Old news', reader)
        const [first] = waitingPushes(rows)
        await advance(2 * MINUTE)
        await settle()
        const [second] = waitingPushes(rows)
        expect(second.run_at).toBeGreaterThan(first.run_at)
        expect(second.payload).toBe(first.payload)
        await advance(60 * MINUTE)
        await settle()
        expect(waitingPushes(rows)).toEqual([])
        expect(testLog()).toContain('this push is too old')
        expect(testLog()).not.toContain('Old news')
    })

    // As after a stop of the server for a night
    test('an old push does not go out', async () => {
        await send([reader.id], ready('Of yesterday'))
        await jobsDone()
        const [row] = await titled('Of yesterday', reader)
        expect(await sendsOf(row)).toBe(1)
        await enqueue(PUSH, { ids: [row.id], until: Date.now() - 1 })
        await jobsDone()
        expect(await sendsOf(row)).toBe(1)
    })

    // The device can have the push, and would sound again
    test('does not send again when the answer takes too long', async () => {
        await setMode('late')
        await send([reader.id], ready('Late answer'))
        await jobsDone()
        const [row] = await titled('Late answer', reader)
        expect(await sendsOf(row)).toBe(1)
        expect(pushesOf(row)).toHaveLength(1)
        expect(testLog()).toContain('the answer of the push took too long')
    })
})

// The last tests, because they have a server of their own
describe('with a limit for a transaction', () => {
    beforeAll(async () => {
        await server.stop()
        await start({ TRANSACTION_LIMIT_MS: 5000 })
    })

    // As on a busy server
    test('a group whose first delivery passes the limit gets the row at the next run', async () => {
        const note = await makeNote('Group that waits', reader)
        await setMode('endless-access')
        await send([reader.id, stranger.id], about(note))
        // Between two tries
        await idle()
        // The second text is of a read that runs at the end of the limit
        const atLimit = /the transaction has ended|could not do this write in time/
        expect(failedRuns()).toEqual([expect.stringMatching(atLimit)])
        expect(await titled('Group that waits', reader)).toEqual([])
        await setMode(null)
        await jobsDone()
        const rows = await titled('Group that waits', reader)
        expect(rows).toHaveLength(1)
        expect(rows.flatMap(pushesOf)).toHaveLength(1)
        expect(await titled('Group that waits', stranger)).toEqual([])
    })
})
