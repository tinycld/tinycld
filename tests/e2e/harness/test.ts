// The `test` of each spec: it gives each worker a Ferrobase test server of its own, so a spec cannot change the
// data of a spec in another worker. Specs in one worker share the database of its server.
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { test as base } from '@playwright/test'
import { type NewMember, type NewMemberRole, newMemberOf } from './accounts'
import { readSeedAnchor } from './seed-anchor'

export { expect } from '@playwright/test'
export type { TestServer }

let workerAnchor: string | null = null

/**
 * The day that the dates of the seeded rows are offsets from, for `seedDay` of lib/seed/seed-dates. Call it in
 * a test, not at the top of the file. It is for the server of the worker: for a further server, use `readSeedAnchor`.
 */
export function seedAnchor(): string {
    if (workerAnchor === null) {
        throw new Error('no anchor: no server runs yet, or the seed environment is firstrun')
    }
    return workerAnchor
}

async function anchorOf(server: TestServer): Promise<string> {
    const anchor = await readSeedAnchor(server)
    const requested = process.env.TINYCLD_SEED_ANCHOR
    if (requested && anchor !== requested) {
        // A setting is not in the key of a kept snapshot, so a run with another request can get this one
        throw new Error(
            `the seed has the anchor ${anchor}, not ${requested}: remove .ferrobase/cache/seed and run again`
        )
    }
    return anchor
}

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
}

// `app` and `prebuilt` are relative: the command runs Playwright in the root of the app
const start = (env: string) =>
    startServer({ app: '.', prebuilt: '../build', env, binary: process.env.FERROBASE_BIN })

export const test = base.extend<TestFixtures, WorkerFixtures>({
    seedEnv: ['test', { option: true, scope: 'worker' }],
    server: [
        async ({ seedEnv }, use) => {
            const server = await start(seedEnv)
            // The seed of `firstrun` stores no anchor and has no user who can read one
            workerAnchor = seedEnv === 'firstrun' ? null : await anchorOf(server)
            await use(server)
            await server.stop()
        },
        { scope: 'worker' },
    ],
    baseURL: async ({ server }, use) => {
        await use(server.url)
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
