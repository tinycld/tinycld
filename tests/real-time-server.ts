// INTERIM, until the pin has the start option of Ferrobase G142 that keeps the real time with a seed: then remove this
// file, `tests/ferrobase-testing.ts` and its alias in `vitest.config.ts`.
//
// With a seed, the clock of a test server starts at the start of the seed clock. Server code in a call with no clock reads
// the real time (G142), so one server would have two times. So the seed starts yesterday, which is always before now, and
// the clock of the server goes to the real time after each start and each reset.
//
// No Node import: Vitest and Playwright both use it. It takes `startServer` as a value, because Vitest gives the one of
// `tests/ferrobase-testing.ts` for the module of the harness.

import type { startServer as harnessStart, TestServer } from '@ferrobase/client/testing'

type StartOptions = Parameters<typeof harnessStart>[0]

const DAY_MS = 24 * 60 * 60 * 1000

/** The page of a test with a DOM. Its `fetch` refuses a request to another origin, as a browser does. */
type Page = { happyDOM?: { setURL: (url: string) => void }; location: { href: string } }

async function asPageOf<Result>(url: string, run: () => Promise<Result>): Promise<Result> {
    const { window } = globalThis as { window?: Page }
    if (window?.happyDOM === undefined) return run()
    const before = window.location.href
    window.happyDOM.setURL(url)
    try {
        return await run()
    } finally {
        window.happyDOM.setURL(before)
    }
}

async function goToRealTime({ url, clock, jobs }: TestServer) {
    await asPageOf(url, async () => {
        // Read before the request: the server clock then ends some milliseconds behind the real time, never ahead of it
        const real = Date.now()
        const now = await clock.now()
        // The clock moves only forward
        await clock.advance(Math.max(0, real - now))
        // The move passes the times of crons, and their jobs must not run among the rows of a test
        await jobs.idle()
    })
}

export async function startAtRealTime(
    startServer: (options: StartOptions) => Promise<TestServer>,
    options: StartOptions
): Promise<TestServer> {
    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10)
    const server = await startServer({
        ...options,
        settings: { 'seed.clock': yesterday, ...options.settings },
    })
    const reset = server.reset.bind(server)
    // The same object: its `seed` and `setupToken` change at a reset
    Object.assign(server, {
        async reset(given?: Parameters<TestServer['reset']>[0]) {
            const answer = await reset(given)
            await goToRealTime(server)
            return answer
        },
    })
    await goToRealTime(server)
    return server
}
