import { resolve } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'

export type { TestServer }

const app = resolve(import.meta.dirname, '../../..')

/** The server of a server test of core. The test stops it in `afterAll`. */
export const startCoreServer = (): Promise<TestServer> =>
    startServer({
        app,
        binary: process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase'),
    })
