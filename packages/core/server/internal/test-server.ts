import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, connect } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { expect, inject, onTestFailed, vi } from 'vitest'

export type { TestServer }

export const app = resolve(import.meta.dirname, '../../../..')

export const coreBinary = () => process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')

// Before a test can replace it with a fake one
const { setTimeout: startTimer } = globalThis

/**
 * Waits until `check` passes, and gives its result. A check that throws or rejects runs again, as in `vi.waitFor`. The
 * wait has no limit in time: a slow machine is not a lost answer. An answer that never comes ends the test at its own
 * limit, and the failure then shows the last refusal of the check. It does not move fake timers. For the value of a hook,
 * use `renderLiveHook`.
 *
 *     await untilPasses(() => expect(session.problem).toBe('storage'))
 */
export async function untilPasses<T>(check: () => T | Promise<T>): Promise<T> {
    let refusal: unknown = new Error('The check that the test waits for never ended')
    let isWaiting = true
    let hasFailed = false
    onTestFailed(() => {
        hasFailed = true
        if (isWaiting) throw refusal
    })
    while (!hasFailed) {
        try {
            const result = await check()
            isWaiting = false
            return result
        } catch (error) {
            refusal = error
        }
        await new Promise<void>(resolve => startTimer(resolve, 20))
    }
    throw refusal
}

/** The server of a server test of core, with the seed of `env`. The test stops it in `afterAll`. */
export async function startCoreServer(env = 'test'): Promise<TestServer> {
    const binary = coreBinary()
    const prebuilt = await serverBuild(inject('serverBuildDir'), binary)
    return startServer({ app, env, binary, prebuilt })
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
 * Parts of the errors of Ferrobase when a try passes a limit of real time, or waits too long for a place. A busy machine
 * gives them. The codes are for a job that puts only the code of an error in its own error.
 */
const LIMITS_OF_TIME = [
    'timeout: ',
    'ran past its time limit',
    'could not do this write in time',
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
        `SELECT id, name, error, run_at, state FROM _jobs
        WHERE state = 'failed' OR (state = 'waiting' AND attempts > 0) ORDER BY run_at`
    )
    const all = found.all().map(row => ({
        id: String(row.id),
        name: String(row.name),
        error: String(row.error),
        at: Number(row.run_at),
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
 * - a schedule or a job with a `delay` whose time comes in these seconds runs;
 * - an hour or a minute of a limit can end. A test of a limit starts at the start of its window;
 * - "now" of the server is after `Date.now()` of the test. Sessions do not move (G75).
 *
 * An error that is no limit of time is a defect that the next try would hide, so it fails the test. A job with no more
 * tries fails it with each error, because its work never comes. `expected` is a part of the error that a test makes on
 * purpose, or a function that knows it. `rounds` is for a test of jobs with no end. With `delayed`, the name of a job, it
 * also moves the clock to each of these jobs that waits for its delay.
 *
 * A try that failed can have done a part of its work, so a list of the calls of a fake can have one call two times.
 * A test that must see the state between two tries uses `server.jobs.idle()`.
 */
export async function settleJobs(
    server: TestServer,
    {
        expected,
        rounds = MOST_ROUNDS,
        delayed,
    }: {
        expected?: string | ((error: string) => boolean)
        rounds?: number
        delayed?: string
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
            await server.jobs.idle()
            const { waiting, ended } = failedJobs(database)
            const lost = ended.filter(({ id }) => !known.failed.has(id))
            for (const { id } of lost) known.failed.add(id)
            const defect =
                lost.find(({ error }) => !isExpected(error)) ??
                waiting.find(({ error }) => !isLimitOfTime(error) && !isExpected(error))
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
