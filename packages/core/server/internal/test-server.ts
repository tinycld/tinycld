import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { globSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, connect, newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import type { ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { expect, inject, vi } from 'vitest'
import { startWithReport } from '../../../../tests/start-report'

export { untilPasses } from '../../../../tests/until-passes'
export type { TestServer }

const root = resolve(import.meta.dirname, '../../../..')

/** The app of the server tests of core: it has no package but core, also with features in packages/. */
export const app = inject('coreAppDir')

export const coreBinary = () => process.env.FERROBASE_BIN ?? resolve(root, '../ferrobase/ferrobase')

/** The server of a server test of core, with the seed of `env`. The test stops it in `afterAll`. */
export const startCoreServer = (env?: string, settings?: Record<string, string>) =>
    startTestServer(app, inject('serverBuildDir'), env, settings)

/** The server of a server test of a package: the app with each package of packages/. */
export function startAppServer(env?: string, settings?: Record<string, string>) {
    const shared = inject('serverBuildDir')
    // With no feature, the two apps are one, and so is their build
    const directory = app === root ? shared : join(shared, 'all')
    mkdirSync(directory, { recursive: true })
    return startTestServer(root, directory, env, settings)
}

async function startTestServer(
    app: string,
    directory: string,
    env = 'test',
    settings?: Record<string, string>
): Promise<TestServer> {
    const binary = coreBinary()
    const from = Date.now()
    const prebuilt = await serverBuild(directory, binary, app)
    const steps = { build: Date.now() - from }
    // Below the 120 s of a hook, whose own error has nothing of the server
    return startWithReport(() => startServer({ app, env, binary, prebuilt, settings }), {
        limitMs: 100_000,
        steps,
    })
}

/**
 * Ends the work that new server code does one time: the check of each saved report. A schedule starts it too, at a move
 * of the clock, so without this call a move can mark a report as broken between two reads of a test. The server needs an owner or an
 * admin, else the work does not start.
 */
export async function finishReportCheck(server: TestServer, reader: Pick<SignedIn, 'fetch'>) {
    const answer = await reader.fetch('/api/core/reports/sources')
    if (!answer.ok) throw new Error(`the check of the reports did not start: ${answer.status}`)
    await server.jobs.idle()
}

/** The database of each server of `startWithJobs`, and the jobs that failed for good before the last `settleJobs`. */
const databases = new WeakMap<TestServer, { path: string; failed: Set<string> }>()

/**
 * Starts a server that `settleJobs` can use. The harness gives no list of the jobs (G101), so the server gets a temporary
 * directory of its own, where its database is found. It changes `TMPDIR` of the process until the server is there, so
 * start one server after the other, and not two at one time.
 *
 *     server = await startWithJobs(() => startServer({ app: app.dir, binary: app.binary, env: 'test' }))
 */
export async function startWithJobs(start: () => Promise<TestServer>): Promise<TestServer> {
    const before = process.env.TMPDIR
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-jobs-'))
    const clean = () => rmSync(directory, { recursive: true, force: true })
    process.env.TMPDIR = directory
    try {
        const started = await start()
        const found = globSync(join(directory, '*/db/data.sqlite'))
        const [path] = found
        if (path === undefined || found.length > 1) {
            await started.stop()
            throw new Error(`startWithJobs found ${found.length} databases, and it needs one`)
        }
        const server = { ...started, stop: () => started.stop().finally(clean) }
        try {
            checkJobsTable(path)
        } catch (error) {
            await server.stop()
            throw error
        }
        databases.set(server, { path, failed: new Set() })
        return server
    } catch (error) {
        clean()
        throw error
    } finally {
        if (before === undefined) delete process.env.TMPDIR
        else process.env.TMPDIR = before
    }
}

/**
 * The functions that the triggers of `users` call, for a write to the database file that passes the server. `ownerRole`
 * is the role that must keep one user: with null, each write is permitted.
 */
export function addUserFunctions(database: DatabaseSync, ownerRole: 'owner' | null = 'owner') {
    // The sign-in system writes the row
    database.function('ferrobase_auth_scope', () => 1)
    database.function('ferrobase_owner_role', () => ownerRole)
    // Each new user has a random tag
    database.function('ferrobase_user_tag', { deterministic: false }, () => newId())
}

/** Opens the database file of a server of `startWithJobs`. A write there passes no rule, no hook and no limit of the server. */
export function withDatabase<T>(server: TestServer, run: (database: DatabaseSync) => T): T {
    const known = databases.get(server)
    if (known === undefined) throw new Error('withDatabase needs a server of startWithJobs')
    const database = new DatabaseSync(known.path)
    try {
        // A job of the server can hold the writer, and with no wait SQLite fails at once
        database.exec('PRAGMA busy_timeout = 20000')
        addUserFunctions(database)
        return run(database)
    } finally {
        database.close()
    }
}

/**
 * Parts of the errors of Ferrobase when a try passes a limit of real time, or waits too long for a place. A busy machine
 * gives them. The codes are for a job that puts only the code of an error in its own error.
 */
const LIMITS_OF_TIME = [
    'timeout: ',
    'ran past its time limit',
    'could not do this write in time',
    'could not do this read in time',
    'the transaction has ended',
    'the call ended before its',
    'the server is busy',
    'no write runtime was free in time',
    'the server stopped this read',
    // The thread of a job gave no answer in its limit. The other jobs of the thread end with it
    'thread_abandoned',
    'hook_timeout',
    'server_busy',
    'transaction_closed',
]

/** Whether the text has an error that a busy machine gives, and a later try does not. */
export const isLimitOfTime = (text: string) => LIMITS_OF_TIME.some(part => text.includes(part))

const CODES_OF_TIME = 'hook_timeout|server_busy|transaction_closed|thread_abandoned|timeout'
const LOGGED_CODE_OF_TIME = new RegExp(`\\\\?"code\\\\?":\\\\?"(?:${CODES_OF_TIME})\\\\?"`)

/** As `isLimitOfTime`, for a line of the log with the kind of an error: it has the code, and not the text. */
export const isLoggedLimitOfTime = (line: string) => LOGGED_CODE_OF_TIME.test(line)

/** The error of `withinTime`: the function of a package gave no answer in the limit of core. */
const SLOW_PACKAGE = 'TimeoutError: The work took too long'

/**
 * The tries of a job that can end with `SLOW_PACKAGE`. A function that never answers must fail the test, and the last try
 * does not show it: the job that starts rules has five tries, and in the last one it gives up with no error.
 */
const SLOW_TRIES = 2

/** Whether a busy machine can be the cause of the failed try, so that the job gets its next one. */
const isFromBusyMachine = ({ error, tries }: { error: string; tries: number }) =>
    isLimitOfTime(error) || (error.includes(SLOW_PACKAGE) && tries <= SLOW_TRIES)

const JOBS_COLUMNS = ['id', 'name', 'error', 'run_at', 'state', 'attempts']
const JOBS_STATES = ['failed', 'replaced', 'running', 'waiting']

/**
 * Throws when `_jobs` is not the table that `failedJobs` knows. That table is internal to Ferrobase, so a new pin can
 * change it, and `settleJobs` would then see no work where there is some. G101 takes its place.
 */
export function checkJobsTable(path: string): void {
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        const table = database.prepare("SELECT sql FROM sqlite_schema WHERE name = '_jobs'").get()
        const columns = database.prepare('PRAGMA table_info(_jobs)').all()
        const names = columns.map(({ name }) => name)
        const missing = JOBS_COLUMNS.filter(name => !names.includes(name))
        // The table permits only the states that its CHECK names, so this finds a new state before a job has it
        const [, list = ''] = String(table?.sql).match(/\bstate IN \(([^)]*)\)/) ?? []
        const states = [...list.matchAll(/'([^']*)'/g)].map(([, state]) => state).sort()
        if (missing.length === 0 && states.join() === JOBS_STATES.join()) return
        throw new Error(
            'Ferrobase changed its table `_jobs`: correct `settleJobs`, or use G101. ' +
                `Missing columns: ${missing.join() || 'none'}. States: ${states.join() || 'none'}`
        )
    } finally {
        database.close()
    }
}

/**
 * The jobs that failed: those that wait for their next try, the first one first, and those with no more tries. A job with
 * a `delay` had no try yet, so it is not here.
 *
 * `_jobs` is internal to Ferrobase, and nothing of the harness gives the same (G101). `checkJobsTable` checks its form.
 */
function failedJobs(database: DatabaseSync) {
    const found = database.prepare(
        `SELECT id, name, error, run_at, state, attempts FROM _jobs
        WHERE state = 'failed' OR (state = 'waiting' AND attempts > 0) ORDER BY run_at`
    )
    const all = found.all().map(row => ({
        id: String(row.id),
        name: String(row.name),
        error: String(row.error),
        at: Number(row.run_at),
        tries: Number(row.attempts),
        isWaiting: row.state === 'waiting',
    }))
    return {
        waiting: all.filter(({ isWaiting }) => isWaiting),
        ended: all.filter(({ isWaiting }) => !isWaiting),
    }
}

/** When the delay of the next job with this name ends. */
function delayedUntil(database: DatabaseSync, name = ''): number | undefined {
    const found = database.prepare(
        `SELECT run_at FROM _jobs WHERE state = 'waiting' AND attempts = 0 AND name = ?
        ORDER BY run_at LIMIT 1`
    )
    const row = found.get(name)
    return row && Number(row.run_at)
}

/** It changes when another connection commits, also a change of a job. */
const versionOf = (database: DatabaseSync) =>
    database.prepare('PRAGMA data_version').get()?.data_version

/** Enough for some jobs that use all their tries. The most tries of a job are the 13 of a delivery of a webhook. */
const MOST_ROUNDS = 200

/**
 * Waits until no `after` hook and no job is at work, and no job waits for its next try. A limit of Ferrobase is in real
 * time, so on a busy machine a job can fail its first try. It then waits for 10 s, 20 s and so on, on the clock of the
 * server. `server.jobs.idle()` does not wait for it, and its rows come in the middle of a later test.
 *
 * A job can start a hook, and a hook can start a job. So it ends only after a round in which nothing was written.
 *
 * It moves the clock of the server to each next try, so there is no real wait. With no failed try, it does not move
 * the clock. After a failed try, the clock is some seconds later, or 150 s after four of them:
 * - a job with a `delay` whose time comes in these seconds runs, and each schedule that is past, also one that the time
 *   that passed reached;
 * - an hour or a minute of a limit can end. A test of a limit starts at the start of its window;
 * - "now" of the server is after `Date.now()` of the test.
 *
 * An error that is no limit of time is a defect that the next try would hide, so it fails the test. A job with no more
 * tries fails it with each error, because its work never comes. `expected` is a part of the error that a test makes on
 * purpose, or a function that knows it. `rounds` is for a test of jobs with no end. With `delayed`, the name of a job, it
 * also moves the clock to each of these jobs that waits for its delay. The limit of core for the function of a package is
 * permitted for `SLOW_TRIES` of a job.
 *
 * A try that failed can have done a part of its work, so a list of the calls of a fake can have one call two times.
 * A test that must see the state between two tries uses `server.jobs.idle()`.
 *
 * `onStep` gets the name of each wait that ended, so a test can say where its time went.
 */
export async function settleJobs(
    server: TestServer,
    {
        expected,
        rounds = MOST_ROUNDS,
        delayed,
        onStep,
    }: {
        expected?: string | ((error: string) => boolean)
        rounds?: number
        delayed?: string
        onStep?: (step: string) => void
    } = {}
): Promise<void> {
    const known = databases.get(server)
    if (known === undefined) throw new Error('settleJobs needs a server of startWithJobs')
    const isExpected =
        typeof expected === 'function'
            ? expected
            : (error: string) => expected !== undefined && error.includes(expected)
    const database = new DatabaseSync(known.path, { readOnly: true })
    let last = 'no job failed, but there was always new work'
    try {
        for (let round = 0; round < rounds; round++) {
            const before = versionOf(database)
            await server.hooks.settled()
            onStep?.(`round ${round}: the hooks settled`)
            await server.jobs.idle()
            const { waiting, ended } = failedJobs(database)
            onStep?.(
                `round ${round}: the jobs are idle, these wait: ${waiting.map(job => job.name)}`
            )
            const lost = ended.filter(({ id }) => !known.failed.has(id))
            for (const { id } of lost) known.failed.add(id)
            const defect =
                lost.find(({ error }) => !isExpected(error)) ??
                waiting.find(job => !isFromBusyMachine(job) && !isExpected(job.error))
            if (defect !== undefined) {
                const what = defect.isWaiting ? 'failed' : 'failed and has no more tries'
                throw new Error(`${defect.name} ${what}: ${defect.error}`)
            }
            // A hook that the end of a job started can be at work, and `idle` does not wait for it
            if (versionOf(database) !== before) continue
            const [next] = waiting
            const at = next?.at ?? delayedUntil(database, delayed)
            if (at === undefined) return
            if (next !== undefined) last = `${next.name} failed: ${next.error}`
            await server.clock.advance(Math.max(0, at - (await server.clock.advance(0))))
        }
    } finally {
        database.close()
    }
    throw new Error(`the jobs have no end after ${rounds} rounds: ${last}`)
}

/** The address that `connect` needs: it takes no HTTP address. */
export const syncUrl = ({ url }: Pick<TestServer, 'url'>) => `${url.replace(/^http/, 'ws')}/ws`

/**
 * An open sync connection of a user of `server.signIn`. The test closes it.
 * The client tries a bad address again without end, so the wait has a limit.
 */
export async function connectAs(
    server: Pick<TestServer, 'url'>,
    { token }: Pick<SignedIn, 'token'>
): Promise<Connection> {
    const url = syncUrl(server)
    const connection = connect({ url, auth: () => token })
    try {
        await vi.waitFor(
            () => expect(connection.status(), `the connection to ${url}`).toBe('open'),
            { timeout: 5_000 }
        )
    } catch (error) {
        connection.close()
        throw error
    }
    return connection
}

interface Served {
    app: ScratchApp
    /** The output of `build` of the app. */
    prebuilt: string
    /** The data directory. The test removes it. */
    data: string
    env?: Record<string, string>
    publicUrl?: string
    /** The delay before the second attempt of a job. It doubles after each failure. */
    retryBaseMs?: number
}

/**
 * The server of a real installation, on a data directory of the test: for a test that stops its server and starts it
 * again, as a test server loses its data at its end.
 */
export async function serve({
    app,
    prebuilt,
    data,
    env = {},
    publicUrl = 'http://127.0.0.1',
    retryBaseMs = 500,
}: Served) {
    const at = ['--data', data, '--port', '0', '--public-url', publicUrl]
    // Nothing moves the clock of this server, and a job that fails its first try on a busy machine would wait for 10 s
    const retry = ['--job-retry-base-ms', String(retryBaseMs)]
    const args = ['serve', '--app', app.dir, '--prebuilt', prebuilt, ...at, ...retry]
    const child = spawn(app.binary, args, { env: { ...process.env, ...env } })
    const closed = once(child, 'close')
    const connections: Connection[] = []
    // With `SIGKILL`, the server ends in the middle of its work
    const stop = async (signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') => {
        for (const connection of connections) connection.close()
        child.kill(signal)
        await closed
    }
    const lines: string[] = []
    createInterface({ input: child.stderr }).on('line', line => lines.push(line))
    const url = await new Promise<string>((resolve, reject) => {
        child.once('close', code => {
            reject(new Error(`serve ended with ${code}\n${lines.slice(-50).join('\n')}`))
        })
        createInterface({ input: child.stdout }).on('line', line => {
            const event = JSON.parse(line)
            if (event.event === 'ready') resolve(event.url)
        })
    })

    function auth(command: string[]) {
        const { status, stdout, stderr } = spawnSync(
            app.binary,
            ['auth', ...command, '--data', data],
            { encoding: 'utf8', input: 'correct horse battery staple' }
        )
        if (status !== 0) throw new Error(`${command.join(' ')}\n${stdout}\n${stderr}`)
        return stdout.trim()
    }

    /** A client of a user that is there. */
    async function connect(id: string) {
        const connection = await connectAs({ url }, { token: auth(['token', '--user', id]) })
        connections.push(connection)
        return { id, connection }
    }

    async function signIn(role = 'member', values: string[] = []) {
        const id = newId()
        const email = `${id.toLowerCase()}@example.test`
        auth([
            ...['create-user', '--id', id, '--email', email, '--role', role],
            ...values,
            '--password-stdin',
        ])
        return connect(id)
    }

    return { url, signIn, connect, stop, log: () => lines }
}
