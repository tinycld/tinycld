import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, connect } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { expect, inject, onTestFailed, vi } from 'vitest'

export type { TestServer }

const app = resolve(import.meta.dirname, '../../../..')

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
    const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')
    const prebuilt = await serverBuild(inject('serverBuildDir'), binary)
    return startServer({ app, env, binary, prebuilt })
}

/** The database of each server of `startWithJobs`. */
const databases = new WeakMap<TestServer, string>()

/**
 * Starts a server that `settleJobs` can use. The harness gives no list of the jobs (G101), so the server gets a temporary
 * directory of its own, where its database is found.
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
        const [database] = found
        if (database === undefined || found.length > 1) {
            await started.stop()
            throw new Error(`startWithJobs found ${found.length} databases, and it needs one`)
        }
        const server = { ...started, stop: () => started.stop().finally(clean) }
        databases.set(server, database)
        return server
    } catch (error) {
        clean()
        throw error
    } finally {
        if (before === undefined) delete process.env.TMPDIR
        else process.env.TMPDIR = before
    }
}

/** Parts of the errors of Ferrobase when a try passes a limit of real time or finds no place. A busy machine gives them. */
const LIMITS_OF_TIME = [
    'timeout: ',
    'could not do this write in time',
    'the transaction has ended',
    'the call ended before its',
    'the server is busy',
]

/** The jobs that failed and wait for their next try, the first one first. A job with a `delay` had no try yet. */
function waitingTries(database: string) {
    const opened = new DatabaseSync(database, { readOnly: true })
    try {
        const found = opened.prepare(
            "SELECT name, error, run_at FROM _jobs WHERE state = 'waiting' AND attempts > 0 ORDER BY run_at"
        )
        return found.all().map(row => ({
            name: String(row.name),
            error: String(row.error),
            at: Number(row.run_at),
        }))
    } finally {
        opened.close()
    }
}

/**
 * Waits until no `after` hook and no job is at work, and no job waits for its next try. A limit of Ferrobase is in real
 * time, so on a busy machine a job can fail its first try. It then waits for 10 s, 20 s and so on, on the clock of the
 * server. `server.jobs.idle()` does not wait for it, and its rows come in the middle of a later test.
 *
 * It moves the clock of the server to each next try, so there is no real wait. With no failed try, it does not move
 * the clock. After a failed try, the clock is some seconds later, or 150 s after four of them:
 * - a schedule or a job with a `delay` whose time comes in these seconds runs;
 * - an hour or a minute of a limit can end. A test of a limit starts at the start of its window;
 * - "now" of the server is after `Date.now()` of the test. Sessions do not move (G75).
 *
 * An error that is no limit of time is a defect that the next try would hide, so it fails the test. `expected` is a part
 * of the error that a test makes on purpose.
 *
 * A try that failed can have done a part of its work, so a list of the calls of a fake can have one call two times.
 * A test that must see the state between two tries uses `server.jobs.idle()`.
 */
export async function settleJobs(
    server: TestServer,
    { expected }: { expected?: string } = {}
): Promise<void> {
    const database = databases.get(server)
    if (database === undefined) throw new Error('settleJobs needs a server of startWithJobs')
    const allowed = expected === undefined ? LIMITS_OF_TIME : [...LIMITS_OF_TIME, expected]
    for (;;) {
        await server.hooks.settled()
        await server.jobs.idle()
        const waiting = waitingTries(database)
        const defect = waiting.find(({ error }) => !allowed.some(text => error.includes(text)))
        if (defect !== undefined) throw new Error(`${defect.name} failed: ${defect.error}`)
        const [next] = waiting
        if (next === undefined) return
        await server.clock.advance(Math.max(0, next.at - (await server.clock.advance(0))))
    }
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
