import { createHash } from 'node:crypto'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createAuth, memoryStorage, type TokenStorage } from '@ferrobase/client/auth'
import { connectToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { signInStep } from '@tinycld/core/client/lib/auth'
import { probeServer } from '@tinycld/core/client/lib/server-address'
import {
    addServer,
    MAX_SAVED_SERVERS,
    readServers,
    setActiveServer,
} from '@tinycld/core/client/lib/servers'
import {
    currentSession,
    forgetServer,
    openSession,
    type Session,
    subscribeSession,
    subscribeUsers,
} from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

// Node has no event for a change in another tab. The session listens from its import on.
const browser = vi.hoisted(() => {
    const events = new EventTarget()
    globalThis.addEventListener = events.addEventListener.bind(events)
    return events
})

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

test.each([
    ['not a server', 'That is not a server address.'],
    ['http://a.example.com', 'This address needs https.'],
])('the address "%s" opens no session', (url, text) => {
    expect(() => openSession({ url, storage: memoryStorage() })).toThrow(text)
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
    expect(session.problem).toBeNull()
    await untilPasses(() => expect(session.problem).toBe('unreachable'))
    expect(session.auth.state).toBe('unknown')
    answers = true
    await untilPasses(() => expect(session.auth.state).toBe('signedOut'))
    expect(session.problem).toBeNull()
})

test('a session whose key store fails starts when the store answers again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const storage = memoryStorage()
    await open(first.url, storage).auth.signIn(EMAIL, PASSWORD)

    let isLocked = true
    const keyStore: TokenStorage = {
        get: async key => {
            // The error of a key store is no `FerrobaseError`
            if (isLocked) throw new Error('the device is locked')
            return storage.get(key)
        },
        set: storage.set,
    }
    const session = open(first.url, keyStore)
    const failed = session.auth
    await untilPasses(() => expect(session.problem).toBe('storage'))
    // Two attempts failed, each with an `Auth` of its own
    expect(session.auth).not.toBe(failed)
    const second = session.auth
    await expect(second.start()).rejects.toThrow('the device is locked')
    const lines = logged.mock.calls.filter(([context]) => context === '[core.session.storage]')
    expect(lines).toEqual([
        [
            '[core.session.storage]',
            expect.objectContaining({ code: 'storage', message: 'the device is locked' }),
        ],
    ])

    isLocked = false
    await untilPasses(() => expect(session.auth.user?.email).toBe(EMAIL))
    expect(session.auth).not.toBe(second)
    expect(session.problem).toBeNull()
})

// The app shows the sign-in form for the problem `storage`. A busy phone can need more than the 10 s of Ferrobase for a
// read, and the user is still signed in.
test('one failed read of the key store is no problem to show', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const storage = memoryStorage()
    await open(first.url, storage).auth.signIn(EMAIL, PASSWORD)

    let reads = 0
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    const session = open(first.url, {
        get: async key => {
            reads += 1
            if (reads === 1) throw new Error('no answer in time')
            await held
            return storage.get(key)
        },
        set: storage.set,
    })
    await untilPasses(() => expect(reads).toBe(2))
    expect(logged).toHaveBeenCalled()
    expect(session.auth.state).toBe('unknown')
    expect(session.problem).toBeNull()
    release()
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(session.problem).toBeNull()
})

test('a key store that names the token in its error does not put it in the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    let token: string | null = null
    const session = open(first.url, {
        get: async () => null,
        set: async (_key, value) => {
            token = value
            throw new Error(`cannot save ${value}`)
        },
    })
    await expect(session.signIn(EMAIL, PASSWORD)).rejects.toMatchObject({
        code: 'storage',
        message: 'cannot save [value]',
    })
    expect(token).toBeTruthy()
    expect(logged).toHaveBeenCalled()
    for (const [, error] of logged.mock.calls) {
        expect(`${error} ${(error as Error).stack}`).not.toContain(token)
    }
})

/** The server does the next request to `path`, and its answer never comes. Resolves when the server has done it. */
function loseNextAnswer(path: string): Promise<void> {
    const { fetch } = globalThis
    const done = Promise.withResolvers<void>()
    let isLost = false
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (isLost || !String(input).endsWith(path)) return fetch(input, init)
        isLost = true
        const answer = await fetch(input, { ...init, signal: undefined })
        expect(answer.status).toBe(200)
        await answer.arrayBuffer()
        done.resolve()
        return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    })
    onTestFinished(() => requests.mockRestore())
    return done.promise
}

/** The clock of the client only: the server keeps the real time. */
const holdTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

/**
 * Call it after the last `open`: the hooks of a test run from the last one to the first, and `close` waits for a request
 * that only its timer ends.
 */
function releaseTimersAtEnd(): void {
    onTestFinished(async () => {
        await vi.runOnlyPendingTimersAsync()
        vi.useRealTimers()
    })
}

// Half of the 30 s in which the server still takes the previous token. The other half is for the way of the second request.
const LONGEST_WAIT_MS = 15_000

test('a renewal whose answer never comes is asked for again in time, and the user stays signed in', async () => {
    const storage = memoryStorage()
    await open(first.url, storage).signIn(EMAIL, PASSWORD)
    holdTimers()
    const isRenewed = loseNextAnswer('/api/auth/refresh')
    const session = open(first.url, storage)
    releaseTimersAtEnd()
    await isRenewed
    expect(session.auth.state).toBe('unknown')
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(session.auth.user?.email).toBe(EMAIL)
})

test('a sign-in whose answer never comes tells it, and the next one works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(async () => {
        await forgetServer(second.url)
        warn.mockRestore()
    })
    setActiveServer(second.url)
    const signIn = () => signInStep(auth => auth.signIn(EMAIL, PASSWORD))
    holdTimers()
    releaseTimersAtEnd()
    const isDone = loseNextAnswer('/api/auth/sign-in')
    let text: string | null = null
    signIn().catch((error: Error) => {
        text = error.message
    })
    await isDone
    expect(text).toBeNull()
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS)
    await untilPasses(() =>
        expect(text).toBe('The server did not answer. Check your connection and try again.')
    )
    await signIn()
    expect(currentSession()?.auth.user?.email).toBe(EMAIL)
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

test('an address where nothing listens, and plain http to another machine, give a text for the user', async () => {
    await expect(probeServer('http://127.0.0.1:1')).rejects.toThrow('No server answered')
    await expect(probeServer('http://a.example.com')).rejects.toThrow('This address needs https')
})

test('a native app goes only to an address that a TinyCld server answers at', async () => {
    const page = await listen((_request, response) => response.end('<!doctype html>'))
    await expect(connectToServer(page)).rejects.toThrow('did not answer like a TinyCld server')
    expect(readServers()).toEqual([])
    await connectToServer(`${first.url}/a/settings`)
    expect(currentSession()?.url).toBe(first.url)
    await forgetServer(first.url)
})

test('a server that never answers is given up', async () => {
    const silent = await listen(() => {})
    await expect(probeServer(silent, 50)).rejects.toThrow('did not answer in time')
})

test('the public config needs no session, and a page of another origin cannot read it', async () => {
    const answer = await first.fetch('/api/core/public-config')
    expect(answer.headers.get('access-control-allow-origin')).toBeNull()
    expect(await answer.json()).toMatchObject({ product: 'tinycld' })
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
    // The same object: two would refresh with one token, and the server would end the session
    expect(currentSession()?.auth).toBe(atFirst?.auth)
    expect(currentSession()?.auth.user?.email).toBe(EMAIL)
    expect(changes).toHaveBeenCalledTimes(3)

    // The same server again is no change: the data of the user must stay open
    setActiveServer(`${first.url}/`)
    expect(changes).toHaveBeenCalledTimes(3)
})

/** A store in `localStorage`, as each tab of one browser has it. */
const plainStorage: TokenStorage = {
    get: async key => localStorage.getItem(key),
    set: async (key, value) =>
        value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value),
}

/** Tells the page that another tab changed the keys of `url`. */
function tellOfOtherTab(url: string): void {
    const hash = createHash('sha256').update(url).digest('hex').slice(0, 16)
    for (const key of [`ferrobase.signedOut.${hash}`, `ferrobase.user.${hash}`]) {
        const event = Object.assign(new Event('storage'), {
            key,
            newValue: localStorage.getItem(key),
        })
        browser.dispatchEvent(event)
    }
}

test('a sign-in and a sign-out in another tab take effect when the last step of a sign-in ends', async () => {
    setActiveServer(first.url)
    const session = currentSession()
    await session?.signIn(EMAIL, PASSWORD)
    const before = session?.auth
    const otherTab = createAuth({ url: first.url, storage: tokenStorage, plainStorage })

    const steps = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const [short, long] = steps.map(step => session?.runSignIn(() => step.promise))
    await otherTab.signIn('collaborator@tinycld.org', PASSWORD)
    tellOfOtherTab(first.url)
    steps[0]?.reject(new Error('a wrong code'))
    await expect(short).rejects.toThrow('a wrong code')
    expect(currentSession()?.auth).toBe(before)
    steps[1]?.resolve()
    await long
    await untilPasses(() => expect(currentSession()?.auth.user?.id).toBe(otherTab.user?.id))

    const step = Promise.withResolvers<void>()
    const running = currentSession()?.runSignIn(() => step.promise)
    await (await otherTab.signOut()).storage
    tellOfOtherTab(first.url)
    expect(currentSession()?.auth.state).toBe('signedIn')
    step.resolve()
    await running
    await untilPasses(() => expect(currentSession()?.auth.state).toBe('signedOut'))
})

test('a change in another tab that this tab already has changes nothing', async () => {
    setActiveServer(first.url)
    const session = currentSession()
    await session?.runSignIn(async auth => {
        await auth.signIn(EMAIL, PASSWORD)
        tellOfOtherTab(first.url)
    })
    expect(currentSession()).toBe(session)
    expect(session?.auth.user?.email).toBe(EMAIL)
})

test('a browser store that fails after a sign-in does not take the result of it', async () => {
    setActiveServer(first.url)
    const session = currentSession()
    const read = vi.spyOn(Storage.prototype, 'getItem')
    onTestFinished(() => read.mockRestore())
    const result = await session?.runSignIn(async auth => {
        await auth.signIn(EMAIL, PASSWORD)
        tellOfOtherTab(first.url)
        read.mockImplementation(() => {
            throw new Error('the store is damaged')
        })
        return 'the result'
    })
    expect(result).toBe('the result')
    expect(session?.auth.user?.email).toBe(EMAIL)
})

const forgetAll = () => Promise.all(readServers().map(({ origin }) => forgetServer(origin)))

test('a server that a full list drops loses its session', async () => {
    await forgetAll()
    setActiveServer(first.url)
    await currentSession()?.auth.signIn(EMAIL, PASSWORD)
    const dropped = currentSession()?.auth
    setActiveServer(second.url)
    for (let i = 2; i < MAX_SAVED_SERVERS; i++) addServer(`https://s${i}.example.com`)
    expect(dropped?.state).toBe('signedIn')

    addServer('https://one-more.example.com')
    expect(readServers().map(server => server.origin)).not.toContain(first.url)
    await untilPasses(() => expect(dropped?.state).toBe('signedOut'))
    await forgetAll()

    setActiveServer(first.url)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.state).toBe('signedOut')
})

test('a removed server loses its session, and no other one becomes the active one', async () => {
    addServer(second.url)
    setActiveServer(first.url)
    await currentSession()?.auth.signIn(EMAIL, PASSWORD)

    await forgetServer(first.url)
    expect(readServers().map(server => server.origin)).toEqual([second.url])
    expect(currentSession()).toBeNull()

    setActiveServer(first.url)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.state).toBe('signedOut')
})

test('a listener hears the user of each server, and each end of a session', async () => {
    await forgetAll()
    const users = new Map<string, string | null>()
    setActiveServer(first.url)
    await currentSession()?.signIn(EMAIL, PASSWORD)
    const id = currentSession()?.auth.user?.id
    // Also a user who was there before the listener
    onTestFinished(subscribeUsers((url, userId) => users.set(url, userId)))
    expect(users.get(first.url)).toBe(id)

    await currentSession()?.signIn('collaborator@tinycld.org', PASSWORD)
    expect(users.get(first.url)).toBe(currentSession()?.auth.user?.id)
    expect(users.get(first.url)).not.toBe(id)

    // Another server on the screen is no end of the session
    setActiveServer(second.url)
    await currentSession()?.auth.start()
    expect(users.get(first.url)).toEqual(expect.any(String))
    expect(users.get(second.url)).toBeNull()

    await forgetServer(first.url)
    expect(users.get(first.url)).toBeNull()
})

test('a removed server that is not the active one loses its session too', async () => {
    setActiveServer(first.url)
    await currentSession()?.auth.signIn(EMAIL, PASSWORD)
    const removed = currentSession()?.auth
    setActiveServer(second.url)
    const active = currentSession()

    await forgetServer(first.url)
    expect(currentSession()).toBe(active)
    expect(removed?.state).toBe('signedOut')

    setActiveServer(first.url)
    await currentSession()?.auth.start()
    expect(currentSession()?.auth.state).toBe('signedOut')
})
