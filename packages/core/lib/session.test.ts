import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { memoryStorage, type TokenStorage } from '@ferrobase/client/auth'
import { probeServer } from '@tinycld/core/lib/server-address'
import { addServer, readServers, setActiveServer } from '@tinycld/core/lib/servers'
import {
    currentSession,
    forgetServer,
    openSession,
    type Session,
    subscribeSession,
} from '@tinycld/core/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const EMAIL = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'

let first: TestServer
let second: TestServer

beforeAll(async () => {
    ;[first, second] = await Promise.all([startCoreServer(), startCoreServer()])
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all([first?.stop(), second?.stop()])
})

function open(url: string, storage: TokenStorage): Session {
    const session = openSession({ url, storage })
    onTestFinished(() => session.close())
    return session
}

// A token for each server, so that the start of a session asks the server
const storageWithToken: TokenStorage = { get: async () => 'a-token', set: async () => {} }

/** An HTTP server that is not TinyCld. */
async function listen(answer: RequestListener) {
    const server = createServer(answer)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    onTestFinished(() => {
        server.closeAllConnections()
        server.close()
    })
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test('a sign-in stays for the next start of the app, on its own server only', async () => {
    const storage = memoryStorage()
    const session = open(first.url, storage)
    await session.auth.start()
    expect(session.auth.state).toBe('signedOut')
    await session.auth.signIn(EMAIL, PASSWORD)
    expect(session.auth.user?.role).toBe('owner')

    const again = open(first.url, storage)
    await again.auth.start()
    expect(again.auth.user?.id).toBe(session.auth.user?.id)

    // The same store, as on a phone: the token of the first server must not reach the second
    const other = open(second.url, storage)
    await other.auth.start()
    expect(other.auth.state).toBe('signedOut')
})

test('a sign-out stays for the next start of the app', async () => {
    const storage = memoryStorage()
    const session = open(first.url, storage)
    await session.auth.signIn(EMAIL, PASSWORD)
    const { server, storage: stores } = await session.auth.signOut()
    expect(await server).toEqual({ serverEnded: true, error: null })
    expect((await stores).stored).toBe(true)

    const again = open(first.url, storage)
    await again.auth.start()
    expect(again.auth.state).toBe('signedOut')
})

test('an address that names no server opens no session', () => {
    expect(() => openSession({ url: 'not a server', storage: memoryStorage() })).toThrow(
        'That is not a server address.'
    )
})

test('a session that starts with no network continues when the server answers', async () => {
    let answers = false
    const url = await listen((request, response) => {
        if (!answers) {
            request.socket.destroy()
            return
        }
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end('{"error":{"code":"invalid_refresh","message":"no session"}}')
    })
    const session = open(url, storageWithToken)
    await session.auth.start()
    expect(session.auth.state).toBe('unknown')
    answers = true
    await vi.waitFor(() => expect(session.auth.state).toBe('signedOut'), { timeout: 5_000 })
})

test('a closed session asks the server no more', async () => {
    let requests = 0
    const url = await listen(request => {
        requests += 1
        request.socket.destroy()
    })
    const session = openSession({ url, storage: storageWithToken })
    await session.close()
    const before = requests
    expect(before).toBeGreaterThan(0)
    await new Promise(resolve => setTimeout(resolve, 1_500))
    expect(requests).toBe(before)
})

test('only a TinyCld server is let in', async () => {
    await expect(probeServer(first.url)).resolves.toBeUndefined()

    const refusal = /did not answer like a TinyCld server/
    const page = await listen((_request, response) => response.end('<!doctype html>'))
    await expect(probeServer(page)).rejects.toThrow(refusal)
    const json = await listen((_request, response) => response.end('{"status":"ok"}'))
    await expect(probeServer(json)).rejects.toThrow(refusal)
    const missing = await listen((_request, response) => response.writeHead(404).end())
    await expect(probeServer(missing)).rejects.toThrow(refusal)
    const broken = await listen((_request, response) => response.writeHead(502).end())
    await expect(probeServer(broken)).rejects.toThrow('HTTP 502')
    await expect(probeServer('ftp://example.com')).rejects.toThrow('not a server address')
})

test('an address that sends the caller to another server is refused, and the other one is named', async () => {
    const moved = await listen((request, response) =>
        response.writeHead(302, { location: `${first.url}${request.url}` }).end()
    )
    await expect(probeServer(moved)).rejects.toThrow(first.url)
})

test('a server that never answers is given up', async () => {
    const silent = await listen(() => {})
    await expect(probeServer(silent, 50)).rejects.toThrow('did not answer in time')
})

test('a page of another origin can read the public config, with no session', async () => {
    const answer = await first.fetch('/api/core/public-config')
    expect(answer.headers.get('access-control-allow-origin')).toBe('*')
    expect(await answer.json()).toEqual({ product: 'tinycld' })
})

test('the current session follows the active server, and each server keeps its user', async () => {
    const changes = vi.fn()
    onTestFinished(subscribeSession(changes))
    expect(currentSession()).toBeNull()

    setActiveServer(first.url)
    const atFirst = currentSession()
    expect(atFirst?.url).toBe(first.url)
    await atFirst?.auth.signIn(EMAIL, PASSWORD)

    setActiveServer(second.url)
    const atSecond = currentSession()
    expect(atSecond?.url).toBe(second.url)
    await atSecond?.auth.start()
    expect(atSecond?.auth.state).toBe('signedOut')

    setActiveServer(first.url)
    expect(currentSession()).not.toBe(atFirst)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.user?.email).toBe(EMAIL)
    expect(changes).toHaveBeenCalledTimes(3)

    // The same server again is no change: the data of the user must stay open
    setActiveServer(`${first.url}/`)
    expect(changes).toHaveBeenCalledTimes(3)
})

test('a removed server loses its session, and the last other one becomes the active one', async () => {
    addServer(second.url)
    setActiveServer(first.url)
    await currentSession()?.auth.signIn(EMAIL, PASSWORD)

    await forgetServer(first.url)
    expect(readServers().map(server => server.origin)).toEqual([second.url])
    expect(currentSession()?.url).toBe(second.url)

    setActiveServer(first.url)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.state).toBe('signedOut')
})

test('a removed server that is not the active one loses its session too', async () => {
    setActiveServer(first.url)
    await currentSession()?.auth.signIn(EMAIL, PASSWORD)
    setActiveServer(second.url)
    const active = currentSession()

    await forgetServer(first.url)
    expect(currentSession()).toBe(active)

    setActiveServer(first.url)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.state).toBe('signedOut')
})
