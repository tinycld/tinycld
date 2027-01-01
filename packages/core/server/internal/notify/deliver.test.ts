import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { notificationId } from '@tinycld/core/server/internal/notify/request'
import { denied, insert, update } from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    makeScratchApp,
    removeSchedules,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    addUserFunctions,
    connectAs,
    isLimitOfTime,
    settleJobs,
    startWithJobs,
} from '@tinycld/core/server/internal/test-server'
import { offName, SWITCHES_APP } from '@tinycld/core/shared/internal/lib/notify/switches'
import {
    afterAll,
    aroundEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

// The delivery in a real server, for a package that has its own jobs.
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
const DELIVER = 'widgets.notify.deliver'
const MINUTE = 60_000
/** Shorter than the limit of a test, so that a wait that fails says what it waited for. */
const WAIT = { timeout: 20_000 }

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
// The packages of an app share the globals
globalThis.endLimits = () => {
    for (const { run, ms } of limits.splice(0)) if (ms < JOB_LIMIT_MS) run()
}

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
import { can, db, hooks, jobs, kv, log, newId, push, routes } from 'ferrobase:server'
import { bindNotifications, isMuted } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

const { endLimits } = globalThis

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
            const [name, only] = ((await kv.get('mode')) ?? '').split(':')
            if (name === 'slow-access' && only !== reader.id) await slowAccess()
            return true
        },
    },
])

/** An answer about the access that comes after the limit of core, when the run makes its next job. */
let startSlow
const slowStarted = new Promise(resolve => { startSlow = resolve })
let endSlow
const slowAccess = () => {
    startSlow()
    return new Promise(resolve => { endSlow = resolve })
}

// The capture of the test server takes each push, so the failures of a service are here
const refusal = (code, message) => Object.assign(new Error(message), { code })
/** As at the limit of a job or at a stop of the server: an error in a timer ends the whole call, and no code runs after it. */
const endRun = () => {
    setTimeout(() => { throw new Error('the run is cut') }, 0)
    return new Promise(() => {})
}
// The first copy of a device of a user has the id of the user, so a failure can name it
const triedOf = options => options.devices ?? [options.data.user]
const allAs = (options, result) => triedOf(options).map(id => ({ id, user: options.data.user, result }))
const answers = {
    down: options => ({ sent: 0, failed: 1, disabled: 0, devices: allAs(options, 'failed') }),
    // The service calls the token of one device invalid, and takes the others
    gone: async ({ users, devices, ...message }) => {
        const answer = await push.send({ ...message, devices: (devices ?? (await kv.get('devices'))).slice(1) })
        const [id] = devices ?? (await kv.get('devices'))
        return { ...answer, disabled: 1, devices: [...answer.devices, { id, user: message.data.user, result: 'gone' }] }
    },
    // One device gives no answer to the service, and the others have the push. \`devices\` in \`kv\` are those of the user
    half: async ({ users, devices, ...message }) => {
        const [broken, ...others] = await kv.get('devices')
        const tried = devices ?? [broken, ...others]
        const rest = tried.filter(id => id !== broken)
        const answer = rest.length > 0 ? await push.send({ ...message, devices: rest }) : { sent: 0, failed: 0, disabled: 0, devices: [] }
        return { ...answer, failed: 1, devices: [...answer.devices, { id: broken, user: message.data.user, result: 'failed' }] }
    },
    error: () => { throw refusal('unavailable_here', 'no devices now') },
    limited: () => { throw refusal('rate_limited', 'too many') },
    invalid: () => { throw refusal('invalid_request', 'bad') },
    // The device has the push, and there is no answer
    late: async options => {
        await push.send(options)
        endLimits()
        return new Promise(() => {})
    },
    // The same, but the limit ends only when the test says so
    silent: async options => {
        await push.send(options)
        while (!(await kv.get('no-more-time')));
        endLimits()
        return new Promise(() => {})
    },
    'slow-access': async () => {
        await slowStarted
        setTimeout(endLimits, 0)
        throw refusal('rate_limited', 'too many')
    },
    // The run ends before the service has it
    stop: () => endRun(),
    // The other user of the job has the push, and core knows it. Then the run ends
    cut: async options => {
        const row = await db.get('core/notifications', options.data.notification_id)
        const isOther = ({ id, push_state }) => id !== row.id && push_state !== 'waiting'
        const others = () => db.find('core/notifications', { where: { title: { _eq: row.title } } })
        while ((await kv.get('answered')) === null || !(await others()).some(isOther));
        return endRun()
    },
}
const service = {
    async send(options) {
        const mode = await kv.get('mode')
        // Not \`newId\`: in a later run of a job it gives the ids of the first run again
        await kv.set('sends:' + options.data.notification_id + ':' + crypto.randomUUID(), true)
        // The mode is of each user, or of some: 'down:<id>,<id>;limited:<id>'
        const modes = (mode ?? '').split(';').map(one => one.split(':'))
        const [name = ''] = modes.find(([, only]) => !only || only.split(',').includes(options.data.user)) ?? []
        if (name !== '') return answers[name](options)
        const answer = await push.send(options)
        await kv.set('answered', true)
        return answer
    },
}

let enqueued = 0
const countedJobs = {
    define: (...args) => jobs.define(...args),
    enqueue: async (...args) => {
        enqueued += 1
        // As when the writer is busy for too long
        const refused = await kv.get('refused-jobs')
        const isRefused = {
            later: args[2]?.delay > 0,
            groups: args[0] === 'widgets.notify.deliver' && args[1].userIds.length <= 40,
        }
        if (refused === args[0] || isRefused[refused]) throw new Error('no job now')
        if (endSlow) {
            endSlow()
            // The time in which core could still send
            for (let turn = 0; turn < 20; turn += 1) await kv.get('mode')
        }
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

// Ferrobase can run an after hook again for the same commit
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
post('/devices', async ({ ids }) => void (await kv.set('devices', ids)))
post('/no-more-time', async ({ isOver }) => void (await kv.set('no-more-time', isOver)))
post('/refused-jobs', async ({ jobs }) => void (await kv.set('refused-jobs', jobs)))
post('/reset', async () => {
    await kv.delete('mode')
    await kv.delete('refused-jobs')
    await kv.set('no-more-time', true)
})
post('/sends', ({ ids }) => Promise.all(ids.map(async id => (await kv.list({ prefix: 'sends:' + id + ':' })).length)))
post('/note-that-fails', (record, db) => db.transaction(async tx => {
    await tx.create('widgets/notes', record)
    throw new Error('rolled back')
}))
`

/** Only a seed can make a demo user. */
const DEMO_EMAIL = 'demo@example.test'

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    await ctx.users.create({ email: '${DEMO_EMAIL}', role: 'guest', demo: true })
})
`

type User = Pick<SignedIn, 'id'>
interface Notification {
    id: string
    user: string
    title: string
    type: string
    package: string
    is_read: boolean
    push_state: string | null
}
interface Push {
    user: string
    payload: { android: { notification: { tag: string } }; data: Record<string, string> }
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
/** An error of it has the log of the call. */
async function ask<Result>(request: () => Promise<Result>): Promise<Result> {
    checkTime()
    const answer = withLog(server, request)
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
    return cleanDatabase(run)
}

/** Also after the time of the test, for its clean-up. */
function cleanDatabase<Result>(run: (database: DatabaseSync) => Result): Result {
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
        addUserFunctions(database)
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

/**
 * Copies of the device of `original`, for each of the users. A device gets a push only while the session of its user that
 * registered it lives, so each user gets a copy of that session too.
 */
const copyDevices = (users: User[], count: number) =>
    withDatabase(database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM _push_devices WHERE false')
        database.exec('CREATE TEMP TABLE signed AS SELECT * FROM _sessions WHERE false')
        database.exec('BEGIN IMMEDIATE')
        database
            .prepare('INSERT INTO one SELECT * FROM _push_devices WHERE user = ?')
            .run(original.id)
        database.exec(
            'INSERT INTO signed SELECT * FROM _sessions WHERE id = (SELECT session FROM one LIMIT 1)'
        )
        // Two sessions cannot have one refresh token, and no copy needs one
        database.exec('UPDATE signed SET refresh_hash = NULL, prev_hash = NULL')
        for (const user of users) {
            const session = newId()
            database.prepare('UPDATE signed SET id = ?, user = ?').run(session, user.id)
            database.exec('INSERT INTO _sessions SELECT * FROM signed')
            for (let made = 0; made < count; made += 1) {
                const id = made === 0 ? user.id : newId()
                // Two devices cannot have one token
                database
                    .prepare('UPDATE one SET id = ?, user = ?, token = ?, session = ?')
                    .run(id, user.id, id, session)
                database.exec('INSERT INTO _push_devices SELECT * FROM one')
            }
        }
        database.exec('COMMIT')
    })

/**
 * Copies whose push did not go out. The rows with the title of `row` go away with the test, also when it fails: a later
 * test that reads the rows of the same user would have too many.
 */
function copyNotification({ id, title, user }: Notification, count: number) {
    onTestFinished(() =>
        cleanDatabase(database => {
            const remove = 'DELETE FROM core_notifications WHERE title = ? AND user = ?'
            database.prepare(remove).run(title, user)
        })
    )
    withDatabase(database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM core_notifications WHERE false')
        database.exec('BEGIN IMMEDIATE')
        database.prepare('INSERT INTO one SELECT * FROM core_notifications WHERE id = ?').run(id)
        const change = database.prepare("UPDATE one SET id = ?, push_state = 'waiting'")
        const copy = database.prepare('INSERT INTO core_notifications SELECT * FROM one')
        for (let made = 0; made < count; made += 1) {
            change.run(newId())
            copy.run()
        }
        database.exec('COMMIT')
    })
}

/** With these details, each read and each write that gives the whole row ends the call (G121). */
const LARGE_DETAILS = JSON.stringify(Array(400_000).fill({}))
/** Over the 1 MiB of an answer of `db.aggregate`, and below the memory of a call. */
const LARGE_BODY = 'x'.repeat(2 * 1024 * 1024)

/** Past the server, which cannot write such a row. */
const makeLarge = (rows: { id: string }[], { details = '', body = '' }) =>
    withDatabase(database => {
        const change = database.prepare(
            `UPDATE core_notifications
            SET details = coalesce(nullif(?, ''), details), body = coalesce(nullif(?, ''), body)
            WHERE id = ?`
        )
        for (const { id } of rows) change.run(details, body, id)
    })

/** As `statesOf`, but it reads no other field. A row that is not there gives undefined. */
const storedStatesOf = (rows: { id: string }[]) =>
    withDatabase(database => {
        const find = database.prepare('SELECT push_state FROM core_notifications WHERE id = ?')
        return rows.map(({ id }) => find.get(id)?.push_state)
    })

async function addDevice(user: SignedIn, token = user.id) {
    await textOf(() =>
        user.fetch('/api/push/devices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                platform: 'android',
                environment: 'production',
                bundle: 'org.example.app',
                token,
            }),
        })
    )
}

/** The text of a good answer. Another answer is an error. */
const textOf = (request: () => Promise<Response>) =>
    ask(async () => {
        const answer = await request()
        const text = await answer.text()
        if (!answer.ok) throw new Error(text)
        return text
    })

async function post<Result = object>(path: string, body: object = {}): Promise<Result> {
    const send = () => server.fetch(`/api/${path}`, { method: 'POST', body: JSON.stringify(body) })
    return JSON.parse(await textOf(send))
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

/** A text of the errors that a test makes on purpose, or a function that knows them. */
type Expected = string | ((error: string) => boolean)

/** The jobs with no `delay` are done. */
async function settle(expected?: Expected) {
    await ask(() => settleJobs(server, { expected }))
    if (hasLimit) return
    // `settleJobs` permits the errors of a busy machine. Here each limit is off, so one of them is a missing `await`
    const defect = failedRuns().find(isLimitOfTime)
    if (defect !== undefined) throw new Error(defect)
}

/** No job waits, also no push with a `delay`, for which `settleJobs` does not wait. */
async function jobsDone(expected?: Expected) {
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
/** Those with no text, which say that a delivery was lost. */
const lostOf = (user: User) =>
    post<Notification[]>('widgets/rows', {
        where: { user: { _eq: user.id }, push_state: { _eq: 'not_delivered' } },
    })
/** For thousands of rows. 5,000 whole rows take more than half of the 16 MiB of a call, and the server code takes 6 more. */
const countOf = (title: string, user: User) =>
    withDatabase(database => {
        const count = database.prepare(
            'SELECT count(*) AS count FROM core_notifications WHERE title = ? AND user = ?'
        )
        return count.get(title, user.id)?.count
    })

function pushes(): Push[] {
    checkTime()
    const files = globSync(join(directory, '*/*/captured-push.jsonl'))
    // Each line ends with a line feed. What is after the last one is empty, or a line that the server still writes
    const lines = files.flatMap(file => readFileSync(file, 'utf8').split('\n').slice(0, -1))
    return lines.map(line => JSON.parse(line) as Push)
}
/** The pushes that a device got for this notification. */
const pushesOf = ({ id }: { id: string }) =>
    pushes().filter(({ payload }) => payload.data.notification_id === id)
/** In the order of `rows`. One call, because each call starts the server code again. */
async function statesOf(rows: { id: string }[]) {
    const where = { id: { _in: rows.map(({ id }) => id) } }
    const found = await post<Notification[]>('widgets/rows', { where })
    return rows.map(({ id }) => found.find(row => row.id === id)?.push_state)
}
const stateOf = async (row: { id: string }) => (await statesOf([row]))[0]
/** The sends of core for each of these notifications, also those that the service refused. */
const allSendsOf = (rows: { id: string }[]) =>
    post<number[]>('widgets/sends', { ids: rows.map(({ id }) => id) })
const sendsOf = async (row: { id: string }) => (await allSendsOf([row]))[0]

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
/** `enqueue` fails for these jobs: those with a delay for `later`, the groups of a delivery for `groups`, or this name. */
const refuseJobs = (jobs: string | null) => post('widgets/refused-jobs', { jobs })
/** For the mode `silent`. */
const setNoMoreTime = (isOver: boolean) => post('widgets/no-more-time', { isOver })
const savePreference = (user: User, name: string) =>
    post('widgets/create', {
        address: 'core/user_preferences',
        record: { app: SWITCHES_APP, name, user: user.id, value: false },
    })
const setNotification = (id: string, set: object) =>
    post('widgets/update', { address: 'core/notifications', id, set })

/** Whether the server has a limit of time that a test can reach. */
let hasLimit = false
async function start(limits: Partial<typeof NO_LIMITS> & { JOB_CONCURRENCY?: number } = {}) {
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
    original = await ask(() => server.signIn({ role: 'member' }))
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
    // Each step of the clock would start one more job, and no delivery needs it
    removeSchedules(app)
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
    await post('widgets/reset')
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
        expect(countOf('Very known', stranger)).toBe(5000)
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await jobsDone()
        expect(countOf('Very known', stranger)).toBe(0)
        // A hook has 100 ms, and the delete of these rows needs more
        expect(testLog()).toContain(`the jobs of the hook: 1 for delete ${note.id}`)
    })

    test('a large row does not keep the row of another user', async () => {
        const users = copyUsers('member', 2)
        const note = await makeNote('Large and small', null)
        const record = { collection: 'widgets/notes', id: note.id }
        await send(
            users.map(({ id }) => id),
            { ...ready(note.title), record }
        )
        await jobsDone()
        const rows = (await Promise.all(users.map(user => titled(note.title, user)))).flat()
        expect(rows).toHaveLength(2)
        makeLarge(rows.slice(0, 1), { details: LARGE_DETAILS })
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await jobsDone()
        expect(storedStatesOf(rows)).toEqual([undefined, undefined])
    })

    test('two withdraws of one record at one time do not fail', async () => {
        const note = await makeNote('Two times', stranger)
        await send([stranger.id], about(note))
        await jobsDone()
        const [row] = await titled('Two times', stranger)
        copyNotification(row, 1999)
        expect(countOf('Two times', stranger)).toBe(2000)
        const record = { collection: 'widgets/notes', id: note.id }
        const payload = { record, userIds: null, until: Date.now() }
        await Promise.all([
            enqueue('widgets.notify.withdraw', payload),
            enqueue('widgets.notify.withdraw', payload),
        ])
        await jobsDone()
        expect(countOf('Two times', stranger)).toBe(0)
    })

    test('the row of a later job stays', async () => {
        const note = await makeNote('Back again', reader)
        // The clock of the server, which stamps the row: it can be some milliseconds behind the one of Node
        const until = await server.clock.now()
        await vi.waitUntil(async () => (await server.clock.now()) > until)
        await send([reader.id], about(note))
        await jobsDone()
        const record = { collection: 'widgets/notes', id: note.id }
        await enqueue('widgets.notify.withdraw', { record, userIds: [reader.id], until })
        await jobsDone()
        expect(await titled('Back again', reader)).toHaveLength(1)
    })

    // The first run deletes two pages. The next run has other rows at the same places, so the server compares the writes
    // and does them. The last test here, because the next run moves the clock
    test('a run that ends in its third page leaves no row for good', async () => {
        const note = await makeNote('Cut withdraw', stranger)
        await send([stranger.id], about(note))
        await jobsDone()
        const [row] = await titled('Cut withdraw', stranger)
        copyNotification(row, 499)
        const run = (sql: string) => withDatabase(database => database.exec(sql))
        run(`CREATE TRIGGER cut_run BEFORE DELETE ON core_notifications
            WHEN (SELECT count(*) FROM core_notifications WHERE title = 'Cut withdraw') = 300
            BEGIN SELECT RAISE(ABORT, 'cut in the third page'); END`)
        try {
            await post('widgets/delete', { address: 'widgets/notes', id: note.id })
            await idle()
            expect(countOf('Cut withdraw', stranger)).toBe(300)
        } finally {
            run('DROP TRIGGER cut_run')
        }
        await jobsDone('cut in the third page')
        expect(countOf('Cut withdraw', stranger)).toBe(0)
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
            android: { notification: { tag: row.id } },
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

    /** A member with a device, and an owner who can change and delete that member. */
    async function makeLeaver() {
        const manager = await ask(() => server.signIn({ role: 'owner' }))
        const leaver = await ask(() => server.signIn({ role: 'member' }))
        copyDevices([leaver], 1)
        const change = async (request: { method: string; body?: string }) => {
            await textOf(() =>
                manager.fetch(`/api/auth/admin/users/${leaver.id}`, {
                    ...request,
                    headers: { 'Content-Type': 'application/json' },
                })
            )
        }
        const pushesToLeaver = () => pushes().filter(({ user }) => user === leaver.id)
        return { leaver, change, pushesToLeaver }
    }

    test('a deleted user gets nothing more', async () => {
        const { leaver, change, pushesToLeaver } = await makeLeaver()
        await send([leaver.id], ready('Not read'))
        await send([leaver.id], ready('Read'))
        await jobsDone()
        const [read] = await titled('Read', leaver)
        await setNotification(read.id, { is_read: true })
        expect(pushesToLeaver()).toHaveLength(2)

        await change({ method: 'DELETE' })
        await send([leaver.id], ready('Too late'))
        await jobsDone()
        expect((await rowsOf(leaver)).map(({ title }) => title)).toEqual(['Read'])
        expect(pushesToLeaver()).toHaveLength(2)
    })

    test('a mention keeps the deleted person', async () => {
        const { leaver, change, pushesToLeaver } = await makeLeaver()
        const find = (address: string, where: object) =>
            post<object[]>('widgets/find', { address, where })
        const makeRow = (title: string, is_read: boolean) =>
            post('widgets/create', {
                address: 'core/notifications',
                record: {
                    user: leaver.id,
                    package: 'widgets',
                    type: 'widgets_ready',
                    title,
                    is_read,
                    is_dismissed: false,
                    created_at: Date.now(),
                },
            })
        await change({ method: 'PATCH', body: JSON.stringify({ name: 'Ann Leaver' }) })
        await makeRow('Read', true)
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
        const before = await rowsOf(leaver)
        expect(before.map(({ title }) => title)).toEqual(['Read'])
        // The delete has work to do
        await makeRow('Not read', false)
        await change({ method: 'DELETE' })
        await jobsDone()
        expect(await rowsOf(leaver)).toEqual(before)
        expect(pushesToLeaver()).toEqual([])
        expect(await find('core/comment_mentions', { mentioned_user: { _eq: leaver.id } })).toEqual(
            [expect.objectContaining({ comment_id: 'c1' })]
        )
        expect(await find('users', { id: { _eq: leaver.id } })).toEqual([
            expect.objectContaining({ name: 'Ann Leaver', deleted: true }),
        ])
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
            await setNotification(row.id, { push_state: 'waiting' })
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

describe('the push of a demo user', () => {
    test('the row comes and no push, and a user of the same job gets one', async () => {
        const [demo] = await post<User[]>('widgets/find', {
            address: 'users',
            where: { email: { _eq: DEMO_EMAIL } },
        })
        copyDevices([demo], 1)
        await send([demo.id, reader.id], ready('For a visitor'))
        await jobsDone()
        const [ofDemo] = await titled('For a visitor', demo)
        const [ofReader] = await titled('For a visitor', reader)
        expect(await allSendsOf([ofDemo, ofReader])).toEqual([0, 1])
        expect(await statesOf([ofDemo, ofReader])).toEqual([null, 'sent'])
        expect(pushesOf(ofReader)).toHaveLength(1)
        // Each line of the push about one notification has its id
        expect(linesOf(directory, ofDemo.id)).toEqual([])
        expect(failedRuns()).toEqual([])
    })

    test('when the read of the user fails, nothing goes out, and the job tries again', async () => {
        const [user] = copyUsers('member', 1)
        copyDevices([user], 1)
        /** No text in UTF-8 cannot be read. Only the check of a demo user reads this field of the user. */
        const setMark = (value: Uint8Array | null) =>
            withDatabase(database => {
                addUserFunctions(database)
                const sql = 'UPDATE users SET demo_package = CAST(? AS TEXT) WHERE id = ?'
                database.prepare(sql).run(value, user.id)
            })
        setMark(new Uint8Array([0xff]))
        await send([user.id], ready('Unknown user'))
        // Between two tries
        await idle()
        const [row] = await titled('Unknown user', user)
        expect(await sendsOf(row)).toBe(0)
        expect(await stateOf(row)).toBe('waiting')
        expect(failedRuns()).not.toEqual([])
        setMark(null)
        await jobsDone('field "demo_package"')
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBe('sent')
    })
})

describe('one time for each user', () => {
    const count = async (title: string) => {
        const rows = await titled(title, reader)
        return { rows: rows.length, pushes: rows.flatMap(pushesOf).length }
    }

    test('a job that runs again writes no second row and sends no second push', async () => {
        const call = { key: newId(), package: 'widgets', request: ready('Again') }
        const payload = { ...call, userIds: [reader.id] }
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

    test('a second call with the key of a large row still reaches another user', async () => {
        const [first, second] = copyUsers('member', 2)
        const key = `test:${newId()}`
        await send([first.id], ready('Large with a key'), { key })
        await jobsDone()
        makeLarge(await titled('Large with a key', first), { details: LARGE_DETAILS })
        await send([first.id, second.id], ready('Large with a key'), { key })
        await jobsDone()
        expect(await titled('Large with a key', second)).toHaveLength(1)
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

    // Only the one job of the hook. `groups.test.ts` has the groups of 1,001 users, and "each user of a crowd" delivers to 90.
    // The server refuses the first group here, so the job fails and waits for its next try, and the test can read it
    test('a hook sends to 1,001 users', async () => {
        await refuseJobs('groups')
        await makeNote('crowd of a create', reader)
        await idle()
        // It tried to make groups, and not to deliver to all of them
        expect(failedRuns()).toEqual([expect.stringContaining('no job now')])
        // All hooks have 100 ms together. With one job, a caller that stops leaves nobody out
        expect(testLog()).toContain('the jobs of the hook: 1 for crowd of a create')
        const [job, ...others] = waitingJobs()
        expect(others).toEqual([])
        expect(job.name).toBe(DELIVER)
        const { userIds } = JSON.parse(job.payload)
        expect(new Set(userIds).size).toBe(1001)
        expect(userIds).toContain(reader.id)
    })

    test('a write that rolls back sends nothing', async () => {
        const record = { title: 'hook that rolls back', reader: reader.id }
        // From the start: the log is in the error too
        const failure = /^\{"error":"rolled back"\}\n/
        await expect(post('widgets/note-that-fails', record)).rejects.toThrow(failure)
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
            // The first line: the log is in the error too
            /^\{"error":".*'automation'/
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
        await savePreference(quiet, offName(TYPE))
        await post('core/administrators', { title: 'Not to each admin' })
        await jobsDone()
        expect(await titled('Not to each admin', admin)).toHaveLength(1)
        expect(await titled('Not to each admin', quiet)).toEqual([])
        const isMuted = (user: User, type: string) => post('widgets/muted', { user: user.id, type })
        expect(await isMuted(quiet, TYPE)).toEqual({ isMuted: true })
        expect(await isMuted(quiet, 'automation')).toEqual({ isMuted: false })
        expect(await isMuted(admin, TYPE)).toEqual({ isMuted: false })
    })

    // A user can write 1 MiB in each of these, and a run that has no memory left delivers to nobody
    test('large values of a user do not stop the delivery to the others', async () => {
        const [quiet, loud, other] = copyUsers('member', 3)
        for (const user of [quiet, loud]) await savePreference(user, 'preferences')
        await savePreference(quiet, offName('widgets_ready'))
        withDatabase(database => {
            const change = database.prepare(
                'UPDATE core_user_preferences SET value = ? WHERE "user" IN (?, ?)'
            )
            expect(change.run(LARGE_DETAILS, quiet.id, loud.id).changes).toBe(3)
        })
        const title = 'With large preferences'
        await send([quiet.id, loud.id, other.id], ready(title))
        await jobsDone()
        expect(await titled(title, quiet)).toEqual([])
        expect(await titled(title, loud)).toHaveLength(1)
        expect(await titled(title, other)).toHaveLength(1)
    })

    test('large avatar texts of users do not stop the delivery to the others', async () => {
        const users = copyUsers('member', 20)
        withDatabase(database => {
            // As in `copyUsers`
            database.function('ferrobase_auth_scope', () => 1)
            const change = database.prepare(
                'UPDATE users SET avatar_crop = ?, avatar_color = ?, avatar_emoji = ? WHERE id = ?'
            )
            const text = 'x'.repeat(1024 * 1024)
            // The last one is as before
            for (const { id } of users.slice(0, -1)) change.run(text, text, text, id)
        })
        const title = 'With large avatars'
        await send(
            users.map(({ id }) => id),
            ready(title)
        )
        await jobsDone()
        const rows = await post<Notification[]>('widgets/rows', {
            where: { title: { _eq: title } },
        })
        expect(rows.map(({ user }) => user).sort()).toEqual(users.map(({ id }) => id).sort())
    })
})

test('each user of a crowd gets one row and one push', async () => {
    const guests = copyUsers('guest', CROWD)
    const [first, last] = [guests.slice(0, CROWD_DEVICES), guests.slice(-1)]
    copyDevices([...first, ...last], 1)
    const ids = guests.map(({ id }) => id)
    const key = newId()
    await send(ids, ready('For all'), { key })
    await settle()
    const rows = await post<Notification[]>('widgets/rows', {
        where: { title: { _eq: 'For all' } },
    })
    expect(rows.map(({ user }) => user).sort()).toEqual([...ids].sort())
    // Each group has the key of the call. With another one, a second call with this key would give a second row
    const ofKey = ids.map(user => notificationId('widgets', key, 'widgets_ready', user))
    expect(rows.map(({ id }) => id).sort()).toEqual((await Promise.all(ofKey)).sort())
    const pushed = rows.flatMap(pushesOf).map(({ user }) => user)
    expect(pushed.sort()).toEqual([...first, ...last].map(({ id }) => id).sort())
    const withDevice = rows.filter(({ push_state }) => push_state === 'sent')
    expect(withDevice.map(({ user }) => user).sort()).toEqual(pushed)
    expect(rows.filter(({ push_state }) => push_state === 'no_device')).toHaveLength(
        CROWD - pushed.length
    )
})

describe('a push that fails', () => {
    const NO_DEVICE = 'no device of the user got the push'
    const NO_ANSWER = 'the push got no answer in time'
    const isPushed = (row: Notification) => pushesOf(row).length > 0
    const closeFor = async (user: User, pkg: string) => {
        const level = await post<{ id: string }>('widgets/create', {
            address: 'core/org_pkg_access',
            record: { user: user.id, pkg, access: 'none' },
        })
        onTestFinished(async () => {
            await post('widgets/delete', { address: 'core/org_pkg_access', id: level.id })
        })
    }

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
        expect(await stateOf(rows[0])).toBe('sent')
    })

    // The state says why. `error` and `stop` also stand for a push that never started
    test.each([
        ['down', NO_DEVICE, 'refused', 0],
        ['error', 'no devices now', 'no_answer', 0],
        ['stop', 'the run is cut', 'no_answer', 0],
        // The device can have the push. Each one replaces the one before, because all have one key
        ['late', NO_ANSWER, 'no_answer', 5],
    ])('is marked after five tries: %s', async (mode, failure, state, pushed) => {
        const title = `Always ${mode}`
        await setMode(mode)
        await send([reader.id], ready(title))
        await jobsDone(failure)
        const [row] = await titled(title, reader)
        expect(await stateOf(row)).toBe(state)
        expect(await sendsOf(row)).toBe(5)
        expect(pushesOf(row)).toHaveLength(pushed)
        const keys = pushesOf(row).map(({ payload }) => payload.android.notification.tag)
        expect(keys).toEqual(Array(pushed).fill(row.id))
        expect(linesOf(directory, row.id, 'core does not try again')).toHaveLength(1)
        // A fifth run that comes to its end writes the line, and the job is done. After one that is cut, a sixth does it
        const pushRuns = failedRuns().filter(line => line.includes(PUSH))
        expect(pushRuns).toHaveLength(mode === 'stop' ? 5 : 4)
    })

    // Only one push is open after the first cut, so it gets no new job, and each run of this job is cut
    test('the only open push of a job that is cut at each try has one line', async () => {
        await setMode(`cut:${stranger.id}`)
        await send([reader.id, stranger.id], ready('Cut at each try'))
        await idle()
        const [known] = await titled('Cut at each try', reader)
        const [open] = await titled('Cut at each try', stranger)
        expect(await statesOf([known, open])).toEqual(['sent', 'waiting'])
        const lines = () => linesOf(directory, open.id, 'core does not try again')
        for (const tries of [2, 3, 4, 5]) {
            await advance((nextRun() ?? 0) - (await advance(0)))
            await idle()
            expect(await sendsOf(open)).toBe(tries)
        }
        expect(lines()).toHaveLength(0)
        const wait = (nextRun() ?? 0) - (await advance(0))
        expect(wait).toBeGreaterThan(0)
        // 160 s with the 10 s of a server that is not of a test
        expect(wait).toBeLessThanOrEqual(16 * NO_LIMITS.JOB_RETRY_BASE_MS)
        await advance(wait)
        await idle()
        expect(lines()).toHaveLength(1)
        expect(nextRun()).toBeUndefined()
        expect(await stateOf(open)).toBe('no_answer')
        expect(await allSendsOf([known, open])).toEqual([1, 5])
        expect([pushesOf(known).length, pushesOf(open).length]).toEqual([1, 0])
        await settle('the run is cut')
    })

    // A cut run gives each open push a job of its own. A run that failed stored its end, so it does not count as cut
    test('a run that failed is no cut run for the next one', async () => {
        await setMode('down')
        await send([reader.id, stranger.id], ready('Failed, not cut'))
        await idle()
        const rows = [
            ...(await titled('Failed, not cut', reader)),
            ...(await titled('Failed, not cut', stranger)),
        ]
        const [first] = waitingPushes(rows)
        await advance((nextRun() ?? 0) - (await advance(0)))
        await idle()
        expect(await allSendsOf(rows)).toEqual([2, 2])
        const after = waitingPushes(rows)
        expect(after.map(({ payload }) => payload)).toEqual([first.payload])
        await setMode(null)
        await jobsDone(NO_DEVICE)
    })

    test('no answer, and then a good service', async () => {
        await setMode('late')
        await send([reader.id], ready('Late answer'))
        // Between two tries
        await idle()
        const [row] = await titled('Late answer', reader)
        expect(pushesOf(row)).toHaveLength(1)
        await setMode(null)
        await jobsDone(NO_ANSWER)
        expect(pushesOf(row)).toHaveLength(2)
        expect(await sendsOf(row)).toBe(2)
        expect(await stateOf(row)).toBe('sent')
    })

    test.each<[string, string, { dataPackage?: string }]>([
        ['the package of the type', 'widgets', {}],
        ['the package of the data', 'gadgets', { dataPackage: 'gadgets' }],
    ])('a push that waits at the change to none for %s does not go out', async (_what, pkg, of) => {
        const title = `Level none in ${pkg}`
        const request = { ...ready(title), ...of }
        await setMode('down')
        await send([reader.id], request)
        await idle()
        const [row] = await titled(title, reader)
        expect(await stateOf(row)).toBe('refused')

        await closeFor(reader, pkg)
        await setMode(null)
        await jobsDone(NO_DEVICE)
        expect(pushesOf(row)).toEqual([])
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBeNull()

        // And a new call makes no row
        await send([reader.id], request)
        await jobsDone()
        expect(await titled(title, reader)).toHaveLength(1)
    })

    // The two other ways in which a push goes on in a new job
    test('a push that waits for its turn does not go out after a change to none', async () => {
        await setMode('limited')
        await send([reader.id], { ...ready('Level none, limited'), dataPackage: 'gadgets' })
        await idle()
        const [row] = await titled('Level none, limited', reader)
        await closeFor(reader, 'gadgets')
        await setMode(null)
        await jobsDone()
        expect(pushesOf(row)).toEqual([])
        expect(await stateOf(row)).toBeNull()
    })

    test('pushes of a cut run do not go out after a change to none', async () => {
        const title = 'Level none, cut'
        await setMode('stop')
        await send([reader.id, stranger.id], { ...ready(title), dataPackage: 'gadgets' })
        await idle()
        const rows = [...(await titled(title, reader)), ...(await titled(title, stranger))]
        await closeFor(reader, 'gadgets')
        await closeFor(stranger, 'gadgets')
        await setMode(null)
        await jobsDone('the run is cut')
        expect(rows.flatMap(pushesOf)).toEqual([])
        expect(await statesOf(rows)).toEqual([null, null])
    })

    test.each(['is_read', 'is_dismissed'])('no second try after: %s', async field => {
        const title = `Between two tries: ${field}`
        await setMode('down')
        await send([reader.id], ready(title))
        await idle()
        const [row] = await titled(title, reader)
        expect(await stateOf(row)).toBe('refused')
        await setNotification(row.id, { [field]: true })
        await setMode(null)
        await jobsDone(NO_DEVICE)
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBeNull()
    })

    test('users with no answer do not stop the others, and each one has five tries', async () => {
        const crowd = copyUsers('member', 12)
        copyDevices(crowd, 1)
        const key = newId()
        const withId = await Promise.all(
            crowd.map(async ({ id: user }) => ({
                user,
                id: await notificationId('widgets', key, 'widgets_ready', user),
            }))
        )
        // The database gives the rows in the order of their ids, so these come first
        withId.sort((a, b) => (a.id < b.id ? -1 : 1))
        const [silent, good] = [withId.slice(0, 8), withId.slice(8)]
        await setNoMoreTime(false)
        await setMode(`silent:${silent.map(({ user }) => user).join(',')}`)
        await send(
            crowd.map(({ id }) => id),
            ready('Many with no answer'),
            { key }
        )
        const pushed = (rows: { id: string }[]) => rows.map(row => pushesOf(row).length)
        await vi.waitUntil(() => pushed(good).every(count => count === 1), WAIT)
        const isKnown = async () => (await statesOf(good)).every(state => state === 'sent')
        await vi.waitUntil(isKnown, WAIT)

        for (const count of [1, 2, 3, 4, 5]) {
            // The time of a run ends only when all have the push of this round
            await vi.waitUntil(() => pushed(silent).every(one => one === count), WAIT)
            await setNoMoreTime(true)
            await idle()
            expect(pushed(silent)).toEqual(Array(8).fill(count))
            // The next try waits
            const next = Math.max(0, ...waitingJobs().map(({ run_at }) => run_at))
            expect(next > (await advance(0))).toBe(count < 5)
            await setNoMoreTime(false)
            if (count < 5) await advance(next - (await advance(0)))
        }
        await settle(NO_ANSWER)
        expect(await statesOf(silent)).toEqual(Array(8).fill('no_answer'))
        for (const row of silent) {
            expect(linesOf(directory, row.id, 'core does not try again')).toHaveLength(1)
        }
        expect(pushed(good)).toEqual([1, 1, 1, 1])
        expect(await allSendsOf(good)).toEqual([1, 1, 1, 1])
    })

    test('a push that fails keeps its tries when another one waits for its turn', async () => {
        await setMode(`down:${stranger.id};limited:${reader.id}`)
        await send([reader.id, stranger.id], ready('Down and limited'))
        for (let turn = 0; turn < 7; turn += 1) {
            await idle()
            await advance((nextRun() ?? 0) - (await advance(0)))
        }
        await idle()
        const [limited] = await titled('Down and limited', reader)
        const [down] = await titled('Down and limited', stranger)
        expect(await sendsOf(down)).toBe(5)
        expect(await stateOf(down)).toBe('refused')
        expect(linesOf(directory, down.id, 'core does not try again')).toHaveLength(1)
        expect(await stateOf(limited)).toBe('waiting')
        await setMode(null)
        await jobsDone()
        expect([pushesOf(limited).length, pushesOf(down).length]).toEqual([1, 0])
        expect(await stateOf(limited)).toBe('sent')
    })

    /** Rows whose push waits again, for a job that a test makes itself. */
    async function waitingRows(title: string, users: User[]) {
        await send(
            users.map(({ id }) => id),
            ready(title)
        )
        await jobsDone()
        const rows = (await Promise.all(users.map(user => titled(title, user)))).flat()
        for (const { id } of rows) await setNotification(id, { push_state: 'waiting' })
        return rows
    }

    // The job of this row runs again for the other one, or because its run ended early
    test.each([
        ['down', NO_DEVICE, 'refused'],
        ['stop', 'the run is cut', 'no_answer'],
    ])('a last try in the first run of a job has one line: %s', async (mode, failure, state) => {
        const [last, other] = await waitingRows(`Last try: ${mode}`, [reader, stranger])
        // The run that is cut ends at the send of the last try
        await setMode(mode === 'stop' ? `stop:${reader.id}` : mode)
        const until = (await advance(0)) + 60 * MINUTE
        await enqueue(PUSH, { ids: [last.id, other.id], until, tries: { [last.id]: 4 } })
        await jobsDone(failure)
        // With the one of the first job
        expect(await sendsOf(last)).toBe(2)
        expect(await stateOf(last)).toBe(state)
        expect(linesOf(directory, last.id, 'core does not try again')).toHaveLength(1)
    })

    // Core reads no details, also not with the write of the result
    test('a row with large details gets its push one time, as the others', async () => {
        const users = copyUsers('member', 3)
        copyDevices(users, 1)
        const rows = await waitingRows('Large details', users)
        const [large, [good]] = [rows.slice(0, 2), rows.slice(2)]
        const before = pushesOf(good).length
        makeLarge(large, { details: LARGE_DETAILS })
        const until = (await advance(0)) + 60 * MINUTE
        await enqueue(PUSH, { ids: rows.map(({ id }) => id), until })
        await jobsDone()
        expect(storedStatesOf(rows)).toEqual(['sent', 'sent', 'sent'])
        expect(pushesOf(good).length).toBeGreaterThan(before)
        // One of the first job, and one of this one
        for (const row of large) expect(await sendsOf(row)).toBe(2)
        expect(failedRuns()).toEqual([])
    })

    // One of them can cut each run, so it must be alone. Here none has a result after the first run
    test('after a cut, each push that is open gets a job of its own', async () => {
        const users = copyUsers('member', 3)
        copyDevices(users, 1)
        const rows = await waitingRows('Each in its own job', users)
        const before = rows.map(row => pushesOf(row).length)
        const ids = rows.map(({ id }) => id)
        const jobsOfRows = () => waitingPushes(rows).map(({ payload }) => JSON.parse(payload))
        await setMode('stop')
        const until = (await advance(0)) + 60 * MINUTE
        await enqueue(PUSH, { ids, until })
        await idle()
        expect(jobsOfRows()).toEqual([{ ids, until }])

        // With this answer each new job waits for its turn, so the test can see it
        await setMode('limited')
        await advance((nextRun() ?? 0) - (await advance(0)))
        await settle('the run is cut')
        const alone = ids.map(id => ({ ids: [id], until, tries: { [id]: 1 }, isAfterCut: true }))
        const found = jobsOfRows()
        expect(found).toHaveLength(alone.length)
        expect(found).toEqual(expect.arrayContaining(alone))

        const [bad, ...others] = rows
        await setMode(`stop:${users[0].id}`)
        await jobsDone('the run is cut')
        expect(await statesOf(others)).toEqual(['sent', 'sent'])
        expect(await stateOf(bad)).toBe('no_answer')
        // Each of the others has the push one time, and the bad one has none
        const added = rows.map((row, index) => pushesOf(row).length - before[index])
        expect(added).toEqual([0, 1, 1])
        expect(linesOf(directory, bad.id, 'core does not try again')).toHaveLength(1)
    })

    test('a push that waits for its turn after a cut still writes before it sends', async () => {
        const [user] = copyUsers('member', 1)
        copyDevices([user], 1)
        const [row] = await waitingRows('Its turn after a cut', [user])
        await setMode('limited')
        const until = (await advance(0)) + 60 * MINUTE
        await enqueue(PUSH, { ids: [row.id], until, isAfterCut: true })
        await settle()
        const [next] = waitingPushes([row])
        expect(JSON.parse(next.payload)).toMatchObject({ ids: [row.id], isAfterCut: true })
        expect(await stateOf(row)).toBe('no_answer')
        await setMode(null)
        await jobsDone()
        expect(await stateOf(row)).toBe('sent')
    })

    test('a text or a record over the limits gets no push, and another user does', async () => {
        const users = copyUsers('member', 3)
        copyDevices(users, 1)
        const rows = await waitingRows('Large text', users)
        makeLarge(rows.slice(0, 1), { body: LARGE_BODY })
        await setNotification(rows[1].id, {
            record_collection: 'widgets/notes',
            record_id: 'x'.repeat(201),
        })
        const until = (await advance(0)) + 60 * MINUTE
        await enqueue(PUSH, { ids: rows.map(({ id }) => id), until })
        await jobsDone()
        expect(storedStatesOf(rows)).toEqual(['invalid', 'invalid', 'sent'])
        // With the one of the first job
        expect(await allSendsOf(rows)).toEqual([1, 1, 2])
        for (const { id } of rows.slice(0, 2)) {
            expect(linesOf(directory, id, 'over the limits')).toHaveLength(1)
        }
    })

    test('no answer about the access before each push', async () => {
        const record = { collection: 'widgets/notes', id: 'of-nobody' }
        const title = 'Breaks at the push'
        await send([reader.id], { type: 'widgets_breaks', title, record })
        await jobsDone()
        const [row] = await titled(title, reader)
        await setNotification(row.id, { push_state: 'waiting', record_id: reader.id })
        await enqueue(PUSH, { ids: [row.id], until: (await advance(0)) + 60 * MINUTE })
        await jobsDone('no answer')
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBe('no_answer')
        expect(linesOf(directory, row.id, 'core does not try again')).toHaveLength(1)
    })

    // The next job has it too, so this run must not send it any more
    test('an answer about the access that comes too late', async () => {
        const record = { collection: 'widgets/notes', id: 'of-nobody' }
        const title = 'Late access'
        await send([reader.id, stranger.id], { type: 'widgets_breaks', title, record })
        await jobsDone()
        const [slow] = await titled(title, reader)
        const [limited] = await titled(title, stranger)
        const ids = [slow.id, limited.id]
        for (const id of ids) await setNotification(id, { push_state: 'waiting' })
        await setMode(`slow-access:${stranger.id}`)
        await enqueue(PUSH, { ids, until: (await advance(0)) + 60 * MINUTE })
        await idle()
        // The one of the first job
        expect(await sendsOf(slow)).toBe(1)
        await setMode(null)
        await jobsDone()
        expect(await sendsOf(slow)).toBe(2)
        expect(await stateOf(slow)).toBe('sent')
    })

    test('a user with no device', async () => {
        await send([member.id], ready('No device'))
        await jobsDone()
        const [row] = await titled('No device', member)
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBe('no_device')
    })

    // The first user signed out with no network, so the server still has the phone for that user
    test('a phone that a second user registers gets no push of the first one', async () => {
        const first = await ask(() => server.signIn({ role: 'member' }))
        const second = await ask(() => server.signIn({ role: 'member' }))
        await addDevice(first, 'one-phone')
        await addDevice(second, 'one-phone')
        await send([first.id, second.id], ready('One phone'))
        await jobsDone()
        const [ofFirst] = await titled('One phone', first)
        const [ofSecond] = await titled('One phone', second)
        expect(await statesOf([ofFirst, ofSecond])).toEqual(['no_device', 'sent'])
        expect(pushesOf(ofFirst)).toEqual([])
        expect(pushesOf(ofSecond)).toHaveLength(1)
    })

    // The device has the push, so a run that starts again must know it
    test('the database refuses the result for a short time', async () => {
        const run = (sql: string) => withDatabase(database => database.exec(sql))
        run(`CREATE TRIGGER no_state BEFORE UPDATE OF push_state ON core_notifications
            BEGIN SELECT RAISE(ABORT, 'no state now'); END`)
        try {
            await send([reader.id], ready('Busy database'))
            await vi.waitUntil(
                async () => (await titled('Busy database', reader)).some(isPushed),
                WAIT
            )
        } finally {
            run('DROP TRIGGER no_state')
        }
        await jobsDone()
        const [row] = await titled('Busy database', reader)
        expect(pushesOf(row)).toHaveLength(1)
        expect(await stateOf(row)).toBe('sent')
        expect(failedRuns()).toEqual([])
    })

    test('no package gives the type now', async () => {
        await send([reader.id], ready('Of a package that is gone'))
        await jobsDone()
        const [row] = await titled('Of a package that is gone', reader)
        await setNotification(row.id, { type: 'widgets_gone', push_state: 'waiting' })
        await enqueue(PUSH, { ids: [row.id], until: (await advance(0)) + 60 * MINUTE })
        await jobsDone()
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBe('invalid')
        expect(linesOf(directory, row.id, 'no package gives this type now')).toHaveLength(1)
    })

    test('the push of one user fails, and the others get theirs one time', async () => {
        await setMode(`down:${stranger.id}`)
        await send([reader.id, stranger.id], ready('One is down'))
        // Between two tries
        await idle()
        const [good] = await titled('One is down', reader)
        const [bad] = await titled('One is down', stranger)
        expect([pushesOf(good).length, pushesOf(bad).length]).toEqual([1, 0])
        await setMode(null)
        await jobsDone(NO_DEVICE)
        expect([pushesOf(good).length, pushesOf(bad).length]).toEqual([1, 1])
        expect(await sendsOf(good)).toBe(1)
    })

    // At its limit of 10 s, or at a stop of the server
    test('a run that ends in the middle sends again only what has no result', async () => {
        await setMode(`cut:${stranger.id}`)
        await send([reader.id, stranger.id], ready('Cut'))
        // Between two tries
        await idle()
        const [known] = await titled('Cut', reader)
        const [open] = await titled('Cut', stranger)
        expect([pushesOf(known).length, pushesOf(open).length]).toEqual([1, 0])
        await setMode(null)
        await jobsDone('the run is cut')
        expect([pushesOf(known).length, pushesOf(open).length]).toEqual([1, 1])
        expect([await sendsOf(known), await sendsOf(open)]).toEqual([1, 2])
    })

    test.each(['down', 'limited'])('%s, and no job for a later send', async mode => {
        const title = `No job: ${mode}`
        await setMode(`${mode}:${stranger.id}`)
        await refuseJobs('later')
        await send([reader.id, stranger.id], ready(title))
        // Between two tries
        await idle()
        const [known] = await titled(title, reader)
        const [open] = await titled(title, stranger)
        expect([pushesOf(known).length, pushesOf(open).length]).toEqual([1, 0])
        await refuseJobs(null)
        await setMode(null)
        await jobsDone(error => error.includes(NO_DEVICE) || error.includes('no job now'))
        expect([pushesOf(known).length, pushesOf(open).length]).toEqual([1, 1])
        expect(await sendsOf(known)).toBe(1)
    })

    test('no answer about the access of one user, and the others get a row', async () => {
        // No other test makes a lost row of this user
        const [loser] = copyUsers('member', 1)
        const record = { collection: 'widgets/notes', id: loser.id }
        await send([reader.id, loser.id], { type: 'widgets_breaks', title: 'Breaks', record })
        // Between two tries: the first one is of the group, and it failed
        await idle()
        expect(await titled('Breaks', reader)).toEqual([])
        // Also through the later runs of the one that has no answer, until its last one
        await jobsDone('no answer')
        const rows = await titled('Breaks', reader)
        expect(rows).toHaveLength(1)
        expect(rows.flatMap(pushesOf)).toHaveLength(1)
        // With no text: see "a delivery that fails at each try"
        expect(await titled('Breaks', loser)).toEqual([])
        expect(await lostOf(loser)).toHaveLength(1)
    })

    // Also when the push of another user of the job fails, and the job runs again
    test('does not try again after: invalid', async () => {
        const title = 'Service invalid'
        await setMode(`invalid:${reader.id};down:${stranger.id}`)
        await send([reader.id, stranger.id], ready(title))
        await jobsDone(NO_DEVICE)
        const [row] = await titled(title, reader)
        const [other] = await titled(title, stranger)
        expect([await sendsOf(row), await sendsOf(other)]).toEqual([1, 5])
        expect(await stateOf(row)).toBe('invalid')
    })

    const ONE_DEVICE = 'a device of the user did not get the push'
    const devicesOf = (user: User) =>
        withDatabase(database =>
            database
                .prepare('SELECT id FROM _push_devices WHERE user = ?')
                .all(user.id)
                .map(({ id }) => String(id))
        )
    /** The pushes of this notification that each of these devices got. */
    const reached = (row: Notification, devices: string[]) => {
        const files = globSync(join(directory, '*/*/captured-push.jsonl'))
        const lines = files.flatMap(file => readFileSync(file, 'utf8').split('\n').slice(0, -1))
        const all = lines.map(line => JSON.parse(line) as Push & { device: string })
        const ofRow = all.filter(({ payload }) => payload.data.notification_id === row.id)
        return devices.map(id => ofRow.filter(({ device }) => device === id).length)
    }

    /** A user with two devices, of which the first one gets no push from the mode `half` or `gone`. */
    async function twoDevices(mode: string) {
        const [user] = copyUsers('member', 1)
        copyDevices([user], 2)
        const devices = [user.id, ...devicesOf(user).filter(id => id !== user.id)]
        await post('widgets/devices', { ids: devices })
        await setMode(mode)
        const title = `Two devices: ${mode} ${user.id}`
        await send([user.id], ready(title))
        await idle()
        const [row] = await titled(title, user)
        return { user, devices, row }
    }

    test('a new try goes only to the devices that did not get the push', async () => {
        const { user, devices, row } = await twoDevices('half')
        expect(reached(row, devices)).toEqual([0, 1])
        expect(await stateOf(row)).toBe('sent')
        expect(waitingPushes([row])).toHaveLength(1)
        // A device that the user registers since the first try gets nothing extra
        const late = newId()
        withDatabase(database => {
            database.exec('CREATE TEMP TABLE one AS SELECT * FROM _push_devices WHERE false')
            database
                .prepare('INSERT INTO one SELECT * FROM _push_devices WHERE id = ?')
                .run(user.id)
            database.prepare('UPDATE one SET id = ?, token = ?').run(late, late)
            database.exec('INSERT INTO _push_devices SELECT * FROM one')
        })
        await setMode(null)
        await jobsDone(ONE_DEVICE)
        expect(reached(row, [...devices, late])).toEqual([1, 1, 0])
        expect(await stateOf(row)).toBe('sent')
        expect((await titled(row.title, user))[0]).toMatchObject({ push_devices: null })
    })

    test('a device that fails at each try leaves the row sent, and one line', async () => {
        const { user, devices, row } = await twoDevices('half')
        await jobsDone(ONE_DEVICE)
        expect(await sendsOf(row)).toBe(5)
        expect(reached(row, devices)).toEqual([0, 1])
        expect(await stateOf(row)).toBe('sent')
        expect(linesOf(directory, row.id, 'core does not try again')).toHaveLength(1)
        expect((await titled(row.title, user))[0]).toMatchObject({ push_devices: null })
    })

    test('after a last try that is cut, the next run takes the waiting devices away', async () => {
        const { user, row } = await twoDevices('half')
        for (const tries of [2, 3, 4, 5]) {
            if (tries === 5) await setMode('stop')
            await advance((nextRun() ?? 0) - (await advance(0)))
            await idle()
            expect(await sendsOf(row)).toBe(tries)
        }
        await advance((nextRun() ?? 0) - (await advance(0)))
        await idle()
        expect(linesOf(directory, row.id, 'core does not try again')).toHaveLength(1)
        expect(nextRun()).toBeUndefined()
        expect((await titled(row.title, user))[0]).toMatchObject({
            push_state: 'sent',
            push_devices: null,
        })
        await settle(error => error.includes(ONE_DEVICE) || error.includes('the run is cut'))
    })

    test('a device whose token is gone gets no new try', async () => {
        const { devices, row } = await twoDevices('gone')
        await jobsDone()
        expect(await sendsOf(row)).toBe(1)
        expect(reached(row, devices)).toEqual([0, 1])
        expect(await stateOf(row)).toBe('sent')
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
        expect(await stateOf(rows[0])).toBe('expired')
    })

    // As after a stop of the server for a night
    test('an old push does not go out', async () => {
        await send([reader.id], ready('Of yesterday'))
        await jobsDone()
        const [row] = await titled('Of yesterday', reader)
        expect(await sendsOf(row)).toBe(1)
        await setNotification(row.id, { push_state: 'waiting' })
        await enqueue(PUSH, { ids: [row.id], until: Date.now() - 1 })
        await jobsDone()
        expect(await sendsOf(row)).toBe(1)
        expect(await stateOf(row)).toBe('expired')
    })

    test('a push that has an end does not go out again', async () => {
        await send([reader.id], ready('Has an end'))
        await jobsDone()
        const [row] = await titled('Has an end', reader)
        await enqueue(PUSH, { ids: [row.id], until: (await advance(0)) + 60 * MINUTE })
        await jobsDone()
        expect(await sendsOf(row)).toBe(1)
    })
})

describe('a delivery that fails at each try', () => {
    const breaks = (title: string, user: User) => ({
        type: 'widgets_breaks',
        title,
        body: 'The secret text',
        path: '/a/widgets/1',
        record: { collection: 'widgets/notes', id: user.id },
    })
    const LOST = 'core.notification.delivery_failed'

    // The others of a group get their rows: see "no answer about the access of one user"
    test('the user gets an empty row', async () => {
        const [loser, quiet] = copyUsers('member', 2)
        copyDevices([loser], 1)
        await savePreference(quiet, offName('widgets_breaks'))
        for (const user of [loser, quiet]) await send([user.id], breaks('Lost', user))
        await jobsDone('no answer')

        expect(await rowsOf(loser)).toEqual([
            expect.objectContaining({
                type: 'widgets_breaks',
                title: '',
                body: null,
                path: null,
                record_collection: null,
                record_id: null,
                details: null,
                push_state: 'not_delivered',
            }),
        ])
        expect(linesOf(directory, loser.id, 'core does not try again')).toHaveLength(1)
        expect(pushes().filter(({ user }) => user === loser.id)).toEqual([])
        // That user would get no notification of this type
        expect(await rowsOf(quiet)).toEqual([])
        expect(testLog()).not.toContain('The secret text')
    })

    test('the administrators get one notification for all losses of an hour', async () => {
        const losers = copyUsers('member', 2)
        const noticesOf = async (user: User) =>
            (await rowsOf(user)).filter(({ type }) => type === LOST)
        const before = (await noticesOf(admin)).length
        // The notice is one for each hour of the clock. The five tries need 31 minutes here
        await advance(60 * MINUTE - ((await advance(0)) % (60 * MINUTE)))
        for (const user of losers) await send([user.id], breaks('Lost for the notice', user))
        await jobsDone('no answer')

        for (const user of losers) expect(await lostOf(user)).toHaveLength(1)
        const notices = await noticesOf(admin)
        expect(notices).toHaveLength(before + 1)
        expect(await noticesOf(owner)).toHaveLength(notices.length)
        expect(JSON.stringify(notices)).toContain('widgets_breaks')
        expect(JSON.stringify(notices)).not.toContain('The secret text')
        expect(testLog()).not.toContain('The secret text')
    })

    // The row is as `the user gets an empty row` finds it
    test('the user can dismiss the empty row, and not say that the push went out', async () => {
        const user = await ask(() => server.signIn({ role: 'member' }))
        const row = await post<{ id: string }>('widgets/create', {
            address: 'core/notifications',
            record: {
                user: user.id,
                package: 'widgets',
                type: 'widgets_breaks',
                title: '',
                push_state: 'not_delivered',
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        })
        const client = { id: user.id, connection: await connectAs(server, user) }
        try {
            await update(client, 'core/notifications', row.id, { is_dismissed: true })
            for (const [field, value] of Object.entries({ push_state: 'sent', title: 'Sent' })) {
                await expect(
                    update(client, 'core/notifications', row.id, { [field]: value })
                ).rejects.toMatchObject(denied)
            }
        } finally {
            client.connection.close()
        }
    })

    test('the database refuses also the row that says so, two times', async () => {
        const [loser] = copyUsers('member', 1)
        const run = (sql: string) => withDatabase(database => database.exec(sql))
        run(`CREATE TRIGGER no_loss BEFORE INSERT ON core_notifications WHEN NEW.title = ''
            BEGIN SELECT RAISE(ABORT, 'no loss now'); END`)
        try {
            await send([loser.id], breaks('Lost on a busy server', loser))
            // Five tries to deliver, and two to write the loss
            for (let count = 1; count < 7; count += 1) {
                await idle()
                await advance((nextRun() ?? 0) - (await advance(0)))
            }
            await idle()
            expect(failedRuns()).toHaveLength(7)
            expect(await rowsOf(loser)).toEqual([])
        } finally {
            run('DROP TRIGGER no_loss')
        }
        await jobsDone(error => error.includes('no answer') || error.includes('no loss now'))
        expect(await lostOf(loser)).toHaveLength(1)
        expect(linesOf(directory, loser.id, 'core does not try again')).toHaveLength(1)
    })

    // The halves of a group of 40 are in `groups.test.ts`. With 4 users, a job for each user would give 3 rows at once
    test('a group that fails makes two jobs, and one user does not stop the others', async () => {
        const group = copyUsers('member', 4)
        const delivered = () =>
            withDatabase(
                database =>
                    database
                        .prepare("SELECT id FROM core_notifications WHERE title = 'In halves'")
                        .all().length
            )
        const nextTry = async () => {
            await advance((nextRun() ?? 0) - (await advance(0)))
            await idle()
        }
        await send(
            group.map(({ id }) => id),
            breaks('In halves', group[0])
        )
        await idle()
        expect(delivered()).toBe(0)
        for (const count of [2, 3]) {
            await nextTry()
            expect(delivered()).toBe(count)
            expect(waitingJobs().filter(({ name }) => name === DELIVER)).toHaveLength(1)
        }
        // What becomes of the one who is alone now: see "no answer about the access of one user"
    })

    // More users than one group has, so the loss needs two transactions
    test('each user of a job that could never make its groups gets the empty row', async () => {
        const users = copyUsers('member', 41)
        const ids = users.map(({ id }) => id)
        await refuseJobs('groups')
        await send(ids, ready('Never in groups'))
        await idle()
        for (let run = 2; run <= 5; run += 1) {
            await advance((nextRun() ?? 0) - (await advance(0)))
            await idle()
        }
        expect(failedRuns()).toEqual(Array(5).fill(expect.stringContaining('no job now')))
        // The next run only writes the loss. The delivery to the administrators is a small group too
        await refuseJobs(null)
        await jobsDone('no job now')
        const rows = await post<Notification[]>('widgets/rows', { where: { user: { _in: ids } } })
        expect(rows.map(({ user }) => user).sort()).toEqual([...ids].sort())
        expect(new Set(rows.map(({ push_state }) => push_state))).toEqual(
            new Set(['not_delivered'])
        )
        const lines = linesOf(directory, 'core does not try again')
        for (const id of ids) expect(lines.filter(line => line.includes(id))).toHaveLength(1)
    })

    test('a user who is disabled in the meantime gets no row', async () => {
        const [leaver] = copyUsers('member', 1)
        await send([leaver.id], breaks('Lost for a leaver', leaver))
        await idle()
        withDatabase(database => {
            database.function('ferrobase_auth_scope', () => 1)
            database.function('ferrobase_owner_role', () => 'owner')
            database.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(leaver.id)
        })
        await jobsDone('no answer')
        expect(await lostOf(leaver)).toEqual([])
    })

    test('the notification to the administrators waits for hours for a server that refuses', async () => {
        await refuseJobs('widgets.notify.deliver')
        await makeNote('admins of a busy server', member)
        // More tries than a delivery has
        for (let run = 0; run < 7; run += 1) {
            await idle()
            await advance((nextRun() ?? 0) - (await advance(0)))
        }
        await idle()
        await refuseJobs(null)
        await jobsDone('no job now')
        expect(await titled('admins of a busy server', owner)).toHaveLength(1)
    })

    test('the log says that the administrators got nothing', async () => {
        await refuseJobs('widgets.notify.deliver')
        await makeNote('admins of a dead server', member)
        await jobsDone('no job now')
        expect(testLog()).toContain('the administrators did not get a notification')
        expect(await titled('admins of a dead server', owner)).toEqual([])
    })
})

// The last tests, because they have servers of their own
describe('with the places for jobs of the smallest server', () => {
    beforeAll(async () => {
        await server.stop()
        await start({ JOB_CONCURRENCY: 4 })
    })

    // 40 users make 5 push jobs, and each job that runs keeps its place until the test ends the time
    test('a push service with no answer does not make the delivery to another user late', async () => {
        const crowd = copyUsers('member', 40)
        copyDevices(crowd, 1)
        const ids = crowd.map(({ id }) => id)
        const [other] = copyUsers('member', 1)
        const pushed = () => pushes().filter(({ user }) => ids.includes(user)).length
        await setNoMoreTime(false)
        await setMode(`silent:${ids.join(',')}`)
        await send(ids, ready('No answer for a crowd'))
        // The sends of 2 jobs
        await vi.waitUntil(() => pushed() >= 16, { timeout: 10_000 })

        await send([other.id], ready('Not late'))
        await vi.waitUntil(() => countOf('Not late', other) === 1, { timeout: 10_000 })
        expect(pushed()).toBe(16)

        await setNoMoreTime(true)
        await settle('the push got no answer in time')
    })
})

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
        const atLimit = /the transaction has ended|could not do this (read|write) in time/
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
