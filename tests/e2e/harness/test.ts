// The `test` of each spec: it gives each worker a Ferrobase test server of its own, so a spec cannot change the
// data of a spec in another worker. Specs in one worker share the database of its server.
import { type SeedStart, startServer, type TestServer } from '@ferrobase/client/testing'
import { type BrowserContext, test as base } from '@playwright/test'
import { type NewMember, type NewMemberRole, newMemberOf } from './accounts'
import { attachFrozenPages, watchFrozenPages } from './frozen-page'

export { expect } from '@playwright/test'
export type { TestServer }

interface TestFixtures {
    /** A further server with an empty state, for a spec that changes shared state. It stops at the end of the test. */
    startSecondServer: (env?: string) => Promise<TestServer>
    /** Makes a user of this test only, on the server of the worker. Each call gives a new email. No page signs in. */
    newMember: (role?: NewMemberRole) => Promise<NewMember>
}

interface WorkerFixtures {
    /** The seed environment of the server of the worker. */
    seedEnv: string
    server: TestServer
    /**
     * The clock of the seed of the worker's server, for `at` and `dayAt` of `@ferrobase/client/seed`. A further server has
     * its own in `server.seed`.
     */
    seedClock: SeedStart
}

// `app` and `prebuilt` are relative: the command runs Playwright in the root of the app. `trustProxy` is for `fetchFrom` in
// `accounts.ts`: a page sends no `X-Forwarded-For`, so it keeps its address
const start = (env: string) =>
    startServer({
        app: '.',
        // Relative too: `global-setup.ts`
        prebuilt: process.env.TINYCLD_E2E_BUILD,
        env,
        binary: process.env.FERROBASE_BIN,
        trustProxy: true,
    })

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
    context: async ({ browser, context }, use, testInfo) => {
        const watches = [watchFrozenPages(context)]
        // A second person of the test has a context of their own
        const watch = (other: BrowserContext) => {
            watches.push(watchFrozenPages(other))
        }
        browser.on('context', watch)
        await use(context)
        browser.off('context', watch)
        await attachFrozenPages(testInfo, async () =>
            (await Promise.all(watches.map(frozenPages => frozenPages()))).flat()
        )
    },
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
