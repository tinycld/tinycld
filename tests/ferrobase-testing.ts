// What Vitest gives for `@ferrobase/client/testing`: the harness, with each test server at the real time. INTERIM: see
// `real-time-server.ts`.

// By its path: the name of the module is this file here
import { startServer as harnessStart } from '../node_modules/@ferrobase/client/src/testing'
import { startAtRealTime } from './real-time-server'

export * from '../node_modules/@ferrobase/client/src/testing'

export const startServer = (options: Parameters<typeof harnessStart>[0]) =>
    startAtRealTime(harnessStart, options)
