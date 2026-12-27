// How each test server of the app starts: at the real time, and with its schedules held.
//
// The clock is the real time, also with a seed and after a reset: the tests and the pages read the time of their own
// machine, and server code reads the time of the server.
//
// A schedule does not fire with the time that passes, so no job of a schedule comes between the rows of a test that does
// not move the clock. A test that wants one runs it with `server.cron.run`, or moves the clock past its time. A move
// fires each schedule that is past, also one that the time that passed reached, so a test that moves the clock must not
// depend on the rows that such a job changes.
//
// No Node import: Vitest and Playwright both use it. It takes `startServer` as a value, because Vitest gives the one of
// `tests/ferrobase-testing.ts` for the module of the harness.

import type { startServer as harnessStart, TestServer } from '@ferrobase/client/testing'

type StartOptions = Parameters<typeof harnessStart>[0]

export const startAtRealTime = (
    startServer: (options: StartOptions) => Promise<TestServer>,
    options: StartOptions
): Promise<TestServer> =>
    startServer({
        cron: 'held',
        ...options,
        settings: { 'seed.clock': 'now', ...options.settings },
    })
