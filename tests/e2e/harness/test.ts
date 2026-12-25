// The `test` of each spec: it gives each worker a Ferrobase test server of its own, so a spec cannot change the
// data of a spec in another worker. Specs in one worker share the database of its server.
import { type SeedStart, startServer, type TestServer } from '@ferrobase/client/testing'
import { type Browser, type BrowserContext, test as base } from '@playwright/test'
import { startAtRealTime } from '../../real-time-server'
import { type NewMember, type NewMemberRole, newMemberOf, nextAddress } from './accounts'
import { giveIdleTime } from './clock'
import { prepareTraces } from './frame-trace'
import {
    attachFreezes,
    endWatches,
    type FreezeWatch,
    freezeRecords,
    watchFrozenPages,
} from './frozen-page'
import { type TakeTurn, takeThreadTurn } from './process-state'

export { expect } from '@playwright/test'
export type { TestServer }

interface TestFixtures {
    /** A further server with an empty state, for a spec that changes shared state. It stops at the end of the test. */
    startSecondServer: (env?: string) => Promise<TestServer>
    /** Makes a user of this test only, on the server of the worker. Each call gives a new email. No page signs in. */
    newMember: (role?: NewMemberRole) => Promise<NewMember>
    /** False only for the spec of the watch, which freezes pages on purpose: the run then keeps no record of them. */
    watchesFreezes: boolean
    /** Where the lines of the watch go: the log of the run. */
    freezeLog: { say: (line: string) => void }
    /** Who may take the state of the threads: a freeze on purpose must not take the turn of a real one. */
    threads: { takeTurn: TakeTurn }
    /** The watch of all pages of the test. `context` ends it before its pages close, for the last look at a failed test. */
    freezes: { end: () => Promise<void> }
}

/** Connects the browser of a worker with the watch of each test. A test that uses no browser must not start one. */
interface WorkerBrowser {
    browser?: Browser
    watch?: (context: BrowserContext) => void
}

interface WorkerFixtures {
    workerBrowser: WorkerBrowser
    /** The seed environment of the server of the worker. */
    seedEnv: string
    server: TestServer
    /**
     * The clock of the seed of the worker's server, for `at` and `dayAt` of `@ferrobase/client/seed`. A further server has
     * its own in `server.seed`.
     */
    seedClock: SeedStart
}

// The settings of each test server. In the links of the mails, `test-server` puts its own address in the place of
// `{origin}`, in a setting of its start only. It counts no throttle of the auth without `test.throttles`
const SETTINGS = {
    'test.throttles': 'on',
    'auth.urls.invite': '{origin}/a/accept-invite#token={token}',
    'auth.urls.reset': '{origin}/a/reset-password#token={token}',
    'auth.urls.setup': '{origin}/a/setup#token={token}',
    'auth.urls.verify': '{origin}/a/verify-email#token={token}',
    'auth.urls.emailChange': '{origin}/a/confirm-email#token={token}',
}

// `app` and `prebuilt` are relative: the command runs Playwright in the root of the app. `trustProxy` is for `fetchFrom` in
// `accounts.ts` and for `giveAddress`
const start = (env: string) =>
    startAtRealTime(startServer, {
        app: '.',
        // Relative too: `global-setup.ts`
        prebuilt: process.env.TINYCLD_E2E_BUILD,
        env,
        binary: process.env.FERROBASE_BIN,
        trustProxy: true,
        settings: SETTINGS,
    })

/**
 * Each context is another client for the server, as persons on their own devices are. With one address for all, the specs
 * of a worker share its limit of 30 invites and reset links in 15 minutes, and the last ones get a refusal.
 */
function giveAddress(context: BrowserContext): void {
    // It goes out before the first request of a page: Playwright keeps the order. It fails only for a context that closed
    context.setExtraHTTPHeaders({ 'X-Forwarded-For': nextAddress() }).catch(() => undefined)
}

/** The record of a freeze can need seconds after a test that passed. With its own limit, it takes no time of the test. */
const FREEZES_MS = 60_000

export const test = base.extend<TestFixtures, WorkerFixtures>({
    seedEnv: ['test', { option: true, scope: 'worker' }],
    server: [
        async ({ seedEnv }, use) => {
            const server = await start(seedEnv)
            await use(server)
            await server.stop()
        },
        { scope: 'worker' },
    ],
    seedClock: [
        async ({ server }, use) => {
            if (server.seed === undefined) throw new Error('the app has no seed')
            await use(server.seed)
        },
        { scope: 'worker' },
    ],
    baseURL: async ({ server }, use) => {
        await use(server.url)
    },
    watchesFreezes: [true, { option: true }],
    freezeLog: { say: line => console.warn(line) },
    threads: { takeTurn: takeThreadTurn },
    workerBrowser: [{}, { scope: 'worker' }],
    browser: [
        async ({ browser, workerBrowser }, use) => {
            workerBrowser.browser = browser
            browser.on('context', context => {
                giveAddress(context)
                giveIdleTime(context)
                workerBrowser.watch?.(context)
            })
            // Nothing waits for it, so it delays no test. A browser that closes before its end has no problem.
            prepareTraces(browser).then(problem => {
                if (problem === undefined || !browser.isConnected()) return
                console.warn(`A freeze in this worker can have no trace. ${problem}`)
            })
            await use(browser)
        },
        { scope: 'worker' },
    ],
    freezes: [
        async ({ watchesFreezes, freezeLog, threads, workerBrowser }, use, testInfo) => {
            if (!watchesFreezes) {
                await use({ end: async () => undefined })
                return
            }
            const records = freezeRecords(
                name => testInfo.outputPath(name),
                line => freezeLog.say(`${testInfo.titlePath.join(' › ')}: ${line}`),
                threads.takeTurn
            )
            const watches: FreezeWatch[] = []
            const watch = (context: BrowserContext) => {
                watches.push(watchFrozenPages(context, records))
            }
            // A context of `beforeAll` is older than the test
            workerBrowser.browser?.contexts().forEach(watch)
            workerBrowser.watch = watch
            const end = () => endWatches(testInfo, watches)
            await use({ end })
            workerBrowser.watch = undefined
            await end()
            await attachFreezes(testInfo, records)
        },
        { auto: true, timeout: FREEZES_MS },
    ],
    context: [
        async ({ context, freezes }, use) => {
            await use(context)
            await freezes.end()
        },
        { scope: 'test', timeout: FREEZES_MS },
    ],
    newMember: async ({ server }, use) => {
        await use(role => newMemberOf(server, role))
    },
    startSecondServer: async ({ seedEnv }, use) => {
        const started: Promise<TestServer>[] = []
        await use((env = seedEnv) => {
            const server = start(env)
            started.push(server)
            return server
        })
        // Also a start that the test did not wait for must end here, and one that failed must not keep the others alive
        const starts = await Promise.allSettled(started)
        const stops = await Promise.allSettled(
            starts.map(start => (start.status === 'fulfilled' ? start.value.stop() : undefined))
        )
        const failed = [...starts, ...stops].find(result => result.status === 'rejected')
        if (failed) throw failed.reason
    },
})
