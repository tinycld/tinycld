import { createHash } from 'node:crypto'
import { defaultMaxListeners, setMaxListeners } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
    createAuth,
    memoryStorage,
    REFRESH_TIMEOUT_MS,
    STORAGE_TIMEOUT_MS,
    type TokenStorage,
} from '@ferrobase/client/auth'
import { connectToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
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
    signOutOf,
    subscribeSession,
    subscribeTabSignOuts,
    subscribeUsers,
} from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

// Node has no event for a change in another tab. The session listens from its import on. An `Auth` listens as long as its
// page lives, so the listeners that a test adds end with the test.
const browser = vi.hoisted(() => {
    const events = new EventTarget()
    const browser = { events, page: undefined as AbortController | undefined }
    globalThis.addEventListener = (type: string, listener: EventListenerOrEventListenerObject) =>
        events.addEventListener(type, listener, { signal: browser.page?.signal })
    return browser
})
beforeEach(() => {
    browser.page = new AbortController()
})
afterEach(() => browser.page?.abort())

// The key store of the app. A read that starts while `isHeld` ends only when the test says so, and fails when its item
// was removed meanwhile
const device = vi.hoisted(() => {
    const values = new Map<string, string>()
    let removals = 0
    const device = {
        isHeld: false,
        running: [] as (() => void)[],
        lastToken: null as string | null,
        refusesRemovals: false,
        tokens: () => [...values.values()],
        store: {
            get: (key: string): Promise<string | null> => {
                const found = values.get(key) ?? null
                if (!device.isHeld) return Promise.resolve(found)
                const before = removals
                return new Promise((resolve, reject) => {
                    device.running.push(() => {
                        if (removals === before) resolve(found)
                        else reject(new Error('Empty key extracted!'))
                    })
                })
            },
            set: async (key: string, value: string | null) => {
                if (value === null) {
                    if (device.refusesRemovals) throw new Error('the key store is busy')
                    removals += 1
                    values.delete(key)
                } else {
                    values.set(key, value)
                    device.lastToken = value
                }
            },
        },
    }
    return device
})
vi.mock('@tinycld/core/client/internal/lib/token-storage', () => ({ tokenStorage: device.store }))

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

/** The token is read from the key store while the sign-out removes it. Each read that runs then ends here. */
async function whileReadsRun(signOut: () => Promise<unknown>): Promise<void> {
    const requests = vi.spyOn(globalThis, 'fetch')
    device.isHeld = true
    const done = signOut()
    // The writes of the sign-out are asked for, and the read still runs
    await new Promise(setImmediate)
    device.isHeld = false
    for (const end of device.running.splice(0)) end()
    await done
    // The requests of the server go out in the background: a renewal first, and then the sign-out itself
    await vi.waitFor(() =>
        expect(requests.mock.calls.map(([input]) => String(input))).toContainEqual(
            expect.stringMatching(/\/sign-out$/)
        )
    )
    await Promise.all(requests.mock.results.map(({ value }) => value))
    requests.mockRestore()
}

async function signedInToken(url: string): Promise<string | null> {
    setActiveServer(url)
    await currentSession()?.signIn(EMAIL, PASSWORD)
    return device.lastToken
}

const signOutHere = () => {
    const auth = currentSession()?.auth
    return auth ? signOutOf(auth) : Promise.reject(new Error('no session'))
}

// The key store of Android removes the key of an item with the item, so a read that still decrypts it fails (G141)
test('a sign-out ends the session on the server, also while a read of the token runs', async () => {
    const token = await signedInToken(first.url)
    await whileReadsRun(signOutHere)
    // One time only: a second use of one token ends the session by itself, and the test would then prove nothing
    const again = await fetch(`${first.url}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: token }),
    })
    expect(again.status).toBe(401)
    // The tests below start with no server
    await forgetAll()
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

/** A store that is locked until `unlock`. The error of a device store is no `FerrobaseError`. */
interface LockedStore {
    storage: TokenStorage
    failures: () => number
    unlock: () => void
}

function lockedKeyStore(storage: TokenStorage): LockedStore {
    let isLocked = true
    let failures = 0
    return {
        storage: {
            get: async key => {
                if (!isLocked) return storage.get(key)
                failures += 1
                throw new Error('the device is locked')
            },
            set: storage.set,
        },
        failures: () => failures,
        unlock: () => {
            isLocked = false
        },
    }
}

// The first read of the plain store is the one that Ferrobase keeps the failure of
function lockedPlainStore(storage: TokenStorage): LockedStore {
    let isLocked = true
    let failures = 0
    const read = Storage.prototype.getItem
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
        this: Storage,
        key: string
    ) {
        if (!isLocked || !key.startsWith('ferrobase.')) return read.call(this, key)
        failures += 1
        throw new Error('the device is locked')
    })
    onTestFinished(() => spy.mockRestore())
    return {
        storage,
        failures: () => failures,
        unlock: () => {
            isLocked = false
        },
    }
}

test.each([
    ['the key store', lockedKeyStore],
    ['the plain store, from its first read', lockedPlainStore],
])('a session whose store fails starts when the store answers again: %s', async (_name, lock) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const storage = memoryStorage()
    await open(first.url, storage).auth.signIn(EMAIL, PASSWORD)

    const store = lock(storage)
    const session = open(first.url, store.storage)
    const { auth } = session
    await untilPasses(() => expect(session.problem).toBe('storage'))
    expect(store.failures()).toBeGreaterThan(1)
    const lines = logged.mock.calls.filter(([context]) => context === '[core.session.storage]')
    expect(lines).toEqual([
        [
            '[core.session.storage]',
            expect.objectContaining({ code: 'storage', message: 'the device is locked' }),
        ],
    ])

    store.unlock()
    await untilPasses(() => expect(session.auth.user?.email).toBe(EMAIL))
    // A second `Auth` on one key store must never exist
    expect(session.auth).toBe(auth)
    expect(session.problem).toBeNull()
})

/** A key store whose next write of a token hangs, until `land` writes it. */
function hungWrite(token: string) {
    const values = new Map<string, string>()
    const hung = { token: null as string | null, land: () => {} }
    let isHanging = false
    const storage: TokenStorage = {
        get: async key => values.get(key) ?? null,
        set: (key, value) => {
            const write = () => {
                if (value === null) values.delete(key)
                else values.set(key, value)
            }
            if (!isHanging || value === null) {
                write()
                return Promise.resolve()
            }
            isHanging = false
            hung.token = value
            return new Promise(resolve => {
                hung.land = () => {
                    write()
                    resolve()
                }
            })
        },
    }
    return {
        storage,
        hung,
        token,
        values: () => [...values.values()],
        hangNext: () => {
            isHanging = true
        },
    }
}

/** A session with a stored token, whose first renewal cannot write the new token in the time limit of Ferrobase. */
async function startWithHungWrite() {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const store = hungWrite('')
    await open(first.url, store.storage).auth.signIn(EMAIL, PASSWORD)
    store.hangNext()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const session = open(first.url, store.storage)
    onTestFinished(async () => {
        await vi.runOnlyPendingTimersAsync()
        vi.useRealTimers()
    })
    await untilPasses(() => expect(store.hung.token).not.toBeNull())
    await vi.advanceTimersByTimeAsync(STORAGE_TIMEOUT_MS)
    return { session, store }
}

/** The refresh tokens that the server gives at a renewal, in their order. No request is changed. */
function givenTokens(): string[] {
    const send = globalThis.fetch
    const given: string[] = []
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const answer = await send(input, init)
        if (String(input).endsWith('/api/auth/refresh') && answer.ok) {
            given.push((await answer.clone().json()).refreshToken)
        }
        return answer
    })
    onTestFinished(() => requests.mockRestore())
    return given
}

test('a write of a renewed token that lands late does not take the place of a newer one', async () => {
    const given = givenTokens()
    const { session, store } = await startWithHungWrite()
    await vi.advanceTimersByTimeAsync(1_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    const newest = given.at(-1)
    expect(newest).not.toBe(store.hung.token)
    expect(store.values()).toEqual([newest])

    store.hung.land()
    await untilPasses(() => expect(store.values()).toEqual([newest]))
})

/** A key store that refuses the next writes of a value. */
function refusingStore() {
    const values = new Map<string, string>()
    let refusals = 0
    const storage: TokenStorage = {
        get: async key => values.get(key) ?? null,
        set: async (key, value) => {
            if (value === null) {
                values.delete(key)
                return
            }
            if (refusals > 0) {
                refusals -= 1
                throw new Error('the key store is busy')
            }
            values.set(key, value)
        },
    }
    return {
        storage,
        values: () => [...values.values()],
        refuse: (count: number) => {
            refusals = count
        },
    }
}

// The server permits only some more uses of a token, and then ends the session
test('a start whose new token the key store refuses three times stays signed in', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const store = refusingStore()
    await open(first.url, store.storage).auth.signIn(EMAIL, PASSWORD)
    const given = givenTokens()
    store.refuse(3)
    const session = open(first.url, store.storage)
    await untilPasses(() => expect(session.auth.state).not.toBe('unknown'))
    expect(session.auth.state).toBe('signedIn')
    expect(store.values()).toEqual([given.at(-1)])
})

test('a token that the key store did not take goes with the next renewal', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    // A server of its own: its clock moves
    const server = await startCoreServer()
    onTestFinished(() => server.stop())
    const store = refusingStore()
    const session = open(server.url, store.storage)
    await session.auth.signIn(EMAIL, PASSWORD)

    const realNow = Date.now.bind(Date)
    let ahead = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead)
    onTestFinished(() => clock.mockRestore())
    const pass = async (time: number) => {
        ahead += time
        await server.clock.advance(time)
    }
    const given = givenTokens()

    await pass(3_600_000)
    store.refuse(1)
    await expect(session.auth.accessToken()).rejects.toMatchObject({ code: 'storage' })
    await pass(3_600_000)
    await expect(session.auth.accessToken()).resolves.toEqual(expect.any(String))
    expect(session.auth.state).toBe('signedIn')
    expect(store.values()).toEqual([given.at(-1)])
})

// The store still has the token of the session that was signed out, and no later request must send it. Ferrobase keeps
// the last value in the memory of one `Auth` (G153), so a second `Auth` on this store would read the old token, as after
// each other write that failed or still runs. That is not covered: only a change in another tab makes a second one.
// Native has no tabs, and the key store of the web is in memory and refuses nothing.
test('a removal that the key store refused leaves no token to read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const token = await signedInToken(first.url)
    device.refusesRemovals = true
    onTestFinished(() => {
        device.refusesRemovals = false
    })
    const signOut = await signOutHere()
    expect(await signOut.isEnded).toBe(true)

    const requests = vi.spyOn(globalThis, 'fetch')
    onTestFinished(() => requests.mockRestore())
    const before = currentSession()?.auth
    setActiveServer(second.url)
    setActiveServer(first.url)
    expect(currentSession()?.auth).toBe(before)
    // The removal of a server from the list signs out again. That asks for a renewal with the token that the client reads.
    expect(device.tokens()).toContain(token)
    await (await signOutHere()).isEnded
    const sent = requests.mock.calls.map(([input, init]) => `${input} ${init?.body}`)
    expect(sent).toEqual([`${first.url}/api/auth/refresh {}`])
    device.refusesRemovals = false
    await forgetServer(first.url)
    await forgetServer(second.url)
})

test('a write of a renewed token that lands late leaves no token after a sign-out', async () => {
    const { session, store } = await startWithHungWrite()
    const { isEnded } = await signOutOf(session.auth)
    expect(await isEnded).toBe(true)
    await untilPasses(() => expect(store.values()).toEqual([]))

    store.hung.land()
    await untilPasses(() => expect(store.values()).toEqual([]))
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
            // After a refused sign-in the client also removes the token, which it gives as `null`
            if (value !== null) token = value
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

// In a browser, one beside it would take the cookie of that moment, which can be the one of another session
test('a slow renewal goes out again only after the client stopped it', async () => {
    const storage = memoryStorage()
    await open(first.url, storage).signIn(EMAIL, PASSWORD)
    const { fetch } = globalThis
    let sent = 0
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (!String(input).endsWith('/api/auth/refresh')) return fetch(input, init)
        sent += 1
        if (sent > 1) return fetch(input, init)
        return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    })
    onTestFinished(() => requests.mockRestore())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const session = open(first.url, storage)
    // `close` waits for the request, which only its timer ends
    onTestFinished(async () => {
        await vi.runOnlyPendingTimersAsync()
        vi.useRealTimers()
    })
    await untilPasses(() => expect(sent).toBe(1))
    // The client itself gives a renewal `REFRESH_TIMEOUT_MS`, then stops it and asks one more time
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS - 1)
    expect(sent).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(sent).toBe(2)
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

test('an address that answers late does not take the place of a newer choice', async () => {
    let answer = () => {}
    let asked = () => {}
    const isAsked = new Promise<void>(resolve => {
        asked = resolve
    })
    const slow = await listen((_request, response) => {
        answer = () => response.end('{"product":"tinycld"}')
        asked()
    })
    const connecting = connectToServer(slow)
    await isAsked
    setActiveServer(first.url)
    answer()
    await connecting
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
        browser.events.dispatchEvent(event)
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

test('a listener that throws does not stop a sign-out that comes from another tab', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    setActiveServer(first.url)
    await currentSession()?.signIn(EMAIL, PASSWORD)
    const otherTab = createAuth({ url: first.url, storage: tokenStorage, plainStorage })
    await otherTab.signIn(EMAIL, PASSWORD)
    onTestFinished(
        subscribeTabSignOuts(() => {
            throw new Error('the notice failed')
        })
    )
    const next = vi.fn()
    onTestFinished(subscribeTabSignOuts(next))
    await (await otherTab.signOut()).storage
    tellOfOtherTab(first.url)
    expect(next).toHaveBeenCalledTimes(1)
    await untilPasses(() => expect(currentSession()?.auth.state).toBe('signedOut'))
    expect(logged).toHaveBeenCalled()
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
    // One `Auth` for each server of the full list and for the dropped one, and the listener of the import
    setMaxListeners(MAX_SAVED_SERVERS + 2, browser.events)
    onTestFinished(() => setMaxListeners(defaultMaxListeners, browser.events))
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
