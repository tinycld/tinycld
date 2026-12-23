import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import type { ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'

/** The wait of Ferrobase before the second attempt of a job. It doubles for each later one. */
const FIRST_RETRY = 10_000

// A hook starts a job, the job writes, and the write runs a hook. No test has a longer chain
const ROUNDS = 3

const attemptOf = (line: string) => Number(/\battempt=(\d+)/.exec(line)?.[1] ?? 1)

/**
 * The attempts of jobs that passed the limit of a transaction, which is a limit of real time. The request that comes
 * after the limit gets the first text, and one that comes after the end of the transaction gets the second.
 */
const lateAttempts = (logs: string) =>
    linesOf(logs, 'job_attempt_failed').filter(line =>
        /could not do this write in time|the transaction has ended/.test(line)
    )

/**
 * The test server of a scratch app, and `settle`, which waits until no hook and no job of it is at work.
 *
 * On a busy computer, a transaction of a job can pass its limit of 1 s. The job then runs again after 10 s, and
 * `jobs.idle()` does not wait for a job that is not due. So a test would look before the run is there, or a later test
 * would get the run. `settle` moves the clock to the next attempt of such a job. A job that fails for another cause
 * waits as before: a test makes that failure itself.
 */
export async function startSettling(app: ScratchApp) {
    const logs = join(app.dir, '../log')
    mkdirSync(logs)
    const server = await startWithLog(logs, binary =>
        startServer({ app: app.dir, binary, env: 'test' })
    )
    let handled = 0
    async function settle() {
        for (let round = 0; round < ROUNDS; round++) {
            await server.hooks.settled()
            await server.jobs.idle()
        }
        const late = lateAttempts(logs)
        const newOnes = late.slice(handled)
        if (newOnes.length === 0) return
        handled = late.length
        const attempt = Math.max(...newOnes.map(attemptOf))
        await server.clock.advance(FIRST_RETRY * 2 ** (attempt - 1))
        await settle()
    }
    return { server, settle } satisfies { server: TestServer; settle: () => Promise<void> }
}
