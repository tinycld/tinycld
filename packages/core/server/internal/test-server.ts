import { resolve } from 'node:path'
import { type Connection, connect } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { expect, inject, vi } from 'vitest'

export type { TestServer }

const app = resolve(import.meta.dirname, '../../../..')

/** The server of a server test of core, with the seed of `env`. The test stops it in `afterAll`. */
export async function startCoreServer(env = 'test'): Promise<TestServer> {
    const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')
    const prebuilt = await serverBuild(inject('serverBuildDir'), binary)
    return startServer({ app, env, binary, prebuilt })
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
