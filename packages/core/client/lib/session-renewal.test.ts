// What the app does when the answer to a renewal of the session is slow or lost. The client of Ferrobase sends the renewal
// again, and the server takes the token of before again. The user must stay signed in.
import { connect } from '@ferrobase/client'
import { memoryStorage, REFRESH_TIMEOUT_MS, type TokenStorage } from '@ferrobase/client/auth'
import { signInStep } from '@tinycld/core/client/lib/auth'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import {
    currentSession,
    forgetServer,
    openSession,
    type Session,
} from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const EMAIL = 'user@tinycld.org'
const OTHER_EMAIL = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    // These tests are of native: the token is in the store, and there is no lock between two sessions
    vi.stubGlobal('navigator', undefined)
    server = await startCoreServer()
})

afterAll(() => server?.stop())

function open(storage: TokenStorage, { url } = server): Session {
    const session = openSession({ url, storage })
    onTestFinished(() => session.close())
    return session
}

type Send = () => Promise<Response>
/** What happens to one request: `send` gives it to the server. */
type Fate = (send: Send, signal: AbortSignal) => Promise<Response>

const untilStopped = (signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        signal.addEventListener('abort', () => reject(signal.reason))
    })

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
/** `giveFates` does not change this one. */
const { setTimeout: startTimer } = globalThis
const realWait = (ms: number) => new Promise<void>(resolve => startTimer(resolve, ms))

const answered: Fate = send => send()
const answerAfter =
    (ms: number): Fate =>
    async (send, signal) => {
        const answer = await send()
        await Promise.race([wait(ms), untilStopped(signal)])
        return answer
    }
const answerLost: Fate = async (send, signal) => {
    await send()
    return untilStopped(signal)
}
const answerCut: Fate = async send => {
    await send()
    throw new TypeError('the connection was cut')
}
const neverSent: Fate = (_send, signal) => untilStopped(signal)

/**
 * Gives each request to `path` its fate, in order, and an answer at once after the last one. Each request reaches the
 * real server. Only the timers and the clock of the client are held, so the server has its own real time.
 */
function giveFates(path: string, ...fates: Fate[]) {
    const { fetch } = globalThis
    const seen = {
        sent: 0,
        done: 0,
        statuses: [] as number[],
        refreshTokens: [] as string[],
    }
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith(path)) return fetch(input, init)
        const fate = fates[seen.sent] ?? answered
        seen.sent += 1
        const signal = init?.signal ?? new AbortController().signal
        const send = async () => {
            const answer = await fetch(input, { ...init, signal: undefined })
            const { refreshToken } = await answer.clone().json()
            seen.statuses.push(answer.status)
            seen.refreshTokens.push(refreshToken)
            seen.done += 1
            return answer
        }
        return fate(send, signal)
    })
    onTestFinished(() => requests.mockRestore())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    return seen
}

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

/** A start of the app of a user who is signed in, with the fates of its renewals. */
const startWith = (...fates: Fate[]) => startOn(server, ...fates)

async function startOn(target: TestServer, ...fates: Fate[]) {
    const kept = memoryStorage()
    let token: string | null = null
    const storage: TokenStorage = {
        get: kept.get,
        set: async (key, value) => {
            token = value
            await kept.set(key, value)
        },
    }
    await open(storage, target).signIn(EMAIL, PASSWORD)
    const seen = giveFates('/api/auth/refresh', ...fates)
    const session = open(storage, target)
    releaseTimersAtEnd()
    return { seen, session, storage, storedToken: () => token }
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const untilDone = (seen: { done: number }, count: number) =>
    untilPasses(() => expect(seen.done).toBe(count))

test('a network where each answer needs 20 s keeps the user, with one request', async () => {
    const { seen, session } = await startWith(answerAfter(20_000))
    await untilDone(seen, 1)
    await advance(19_999)
    expect(session.auth.state).toBe('unknown')
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    await advance(60_000)
    expect(seen.sent).toBe(1)
})

test('after a lost answer the renewal goes out again, and the server gives the same pair', async () => {
    const { seen, session, storedToken } = await startWith(answerLost)
    await untilDone(seen, 1)
    // No second request beside the first one: the server permits only some uses of one token
    await advance(REFRESH_TIMEOUT_MS - 1)
    expect(seen.sent).toBe(1)
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.statuses).toEqual([200, 200])
    expect(seen.refreshTokens[1]).toBe(seen.refreshTokens[0])
    expect(storedToken()).toBe(seen.refreshTokens[0])
    await advance(60_000)
    expect(seen.sent).toBe(2)
})

test('two lost answers keep the user', async () => {
    const { seen, session } = await startWith(answerLost, answerLost)
    await untilDone(seen, 1)
    await advance(REFRESH_TIMEOUT_MS)
    await untilDone(seen, 2)
    await advance(REFRESH_TIMEOUT_MS)
    await untilPasses(() => expect(session.problem).toBe('unreachable'))
    await untilSignedIn(session)
    expect(seen.statuses).toEqual([200, 200, 200])
    expect(await session.auth.listSessions()).not.toEqual([])
})

/** Moves the clock of the client on until the user is known: each retry of a start first asks the real server. */
const untilSignedIn = (session: Session) =>
    untilPasses(async () => {
        await advance(1_000)
        await realWait(50)
        expect(session.auth.state).toBe('signedIn')
    })

/** As `advance`, in steps of a second with real time between them, so that a health check has its answer. */
async function passTime(ms: number) {
    for (let passed = 0; passed < ms; passed += 1_000) {
        await advance(1_000)
        await realWait(20)
    }
}

// The server permits only some lost answers of one token, so the retries of the start must not end the waits of the client
test('a server that answers its health check and loses each renewal gets no extra request', async () => {
    const offline: Fate = () => Promise.reject(new TypeError('no network'))
    const { seen } = await startWith(...Array<Fate>(20).fill(offline))
    // Two requests at once, two after the first wait of 4 to 6 s, and the next after a wait of 12 to 18 s
    await passTime(18_000)
    expect(seen.sent).toBe(4)
})

test('a start during an outage renews at the first health check that answers', async () => {
    const storage = memoryStorage()
    await open(storage).signIn(EMAIL, PASSWORD)
    let isUp = false
    const { fetch } = globalThis
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!isUp) throw new TypeError('no network')
        return fetch(input, init)
    })
    onTestFinished(() => requests.mockRestore())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const session = open(storage)
    releaseTimersAtEnd()
    // By now the client waits 36 s or more before its next renewal
    await advance(40_000)
    expect(session.problem).toBe('unreachable')

    isUp = true
    // To the next retry of the start
    await advance(5_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
})

test('two answers that are cut at once keep the user, and the next request goes out after a wait', async () => {
    const { seen, session } = await startWith(answerCut, answerCut)
    await untilDone(seen, 2)
    await passTime(3_000)
    expect(seen.sent).toBe(2)
    expect(session.auth.state).toBe('unknown')
    await untilSignedIn(session)
    expect(seen.statuses).toEqual([200, 200, 200])
})

test('health checks that fail and answer in turn end the wait of the client one time', async () => {
    const storage = memoryStorage()
    await open(storage).signIn(EMAIL, PASSWORD)
    let healthChecks = 0
    const { fetch } = globalThis
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (String(input).endsWith('/api/auth/refresh')) throw new TypeError('no network')
        healthChecks += 1
        if (healthChecks % 2 === 1) throw new TypeError('no network')
        return fetch(input, init)
    })
    onTestFinished(() => requests.mockRestore())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const session = open(storage)
    releaseTimersAtEnd()
    const renewals = vi.spyOn(session.auth, 'renewNow')

    await passTime(50_000)
    expect(healthChecks).toBeGreaterThanOrEqual(4)
    expect(renewals).toHaveBeenCalledTimes(1)
})

test('the user stays signed in when no request reached the server, and the network comes back', async () => {
    const { seen, session } = await startWith(neverSent, neverSent)
    await advance(REFRESH_TIMEOUT_MS)
    await untilPasses(() => expect(seen.sent).toBe(2))
    await advance(REFRESH_TIMEOUT_MS)
    await untilPasses(() => expect(session.problem).toBe('unreachable'))
    await untilSignedIn(session)
    expect(seen.sent).toBe(3)
})

test('an app that stops before it stores the new token, and starts after the grace time, keeps the user', async () => {
    vi.stubEnv('FERROBASE_AUTH_REFRESH_GRACE_SECONDS', '1')
    const strict = await startCoreServer().finally(() => vi.unstubAllEnvs())
    onTestFinished(() => strict.stop())
    // The last one is of the first app, which cannot stop in a test
    const { seen, storage, storedToken } = await startOn(strict, answerLost, answered, neverSent)
    const old = storedToken()
    await untilDone(seen, 1)
    expect(storedToken()).toBe(old)
    // Of the server, whose clock no test moves
    await realWait(1_100)

    const next = open(storage, strict)
    await untilPasses(() => expect(next.auth.state).toBe('signedIn'))
    expect(seen.statuses).toEqual([200, 200])
    // Not the pair of before: the grace time is over
    expect(seen.refreshTokens[1]).not.toBe(seen.refreshTokens[0])
    expect(storedToken()).toBe(seen.refreshTokens[1])
    expect(await next.auth.listSessions()).not.toEqual([])
    // Else the first app would not end with the test
    await advance(REFRESH_TIMEOUT_MS)
    await untilPasses(() => expect(seen.sent).toBe(3))
    await advance(REFRESH_TIMEOUT_MS)
})

// The client cannot take back a request that is on its way. One that comes later than the grace time (60 s) after the use
// of the new token still ends the session.
test('a stopped renewal that reaches the server after the next one ends no good session', async () => {
    const arrival = Promise.withResolvers<void>()
    const { seen, session } = await startWith((send, signal) => {
        void arrival.promise.then(send)
        return untilStopped(signal)
    })
    await untilPasses(() => expect(seen.sent).toBe(1))
    await advance(REFRESH_TIMEOUT_MS)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    // The server learns that the app has the new token
    expect(await session.auth.listSessions()).not.toEqual([])

    arrival.resolve()
    await untilDone(seen, 2)
    expect(seen.statuses).toEqual([200, 409])
    expect(await session.auth.listSessions()).not.toEqual([])
    // Also the next renewal of the app
    vi.setSystemTime(Date.now() + 9.5 * 60_000)
    expect(await session.auth.accessToken()).not.toBeNull()
    expect(session.auth.state).toBe('signedIn')
})

test('the requests and the connection of a signed-in app share one renewal and its second request', async () => {
    const storage = memoryStorage()
    const { auth } = open(storage)
    await auth.signIn(EMAIL, PASSWORD)
    const seen = giveFates('/api/auth/refresh', answerLost)
    releaseTimersAtEnd()
    // The access token lives ten minutes. The clock of this process, not of the server, tells the client that it ends.
    vi.setSystemTime(Date.now() + 9.5 * 60_000)
    const answers = [1, 2].map(() => auth.fetch('/api/core/public-config'))
    const connection = connect({ url: syncUrl(server), auth })
    onTestFinished(() => connection.close())
    await untilDone(seen, 1)
    await advance(REFRESH_TIMEOUT_MS)
    for (const answer of await Promise.all(answers)) expect(answer.status).toBe(200)
    await untilPasses(() => expect(connection.status()).toBe('open'))
    expect(seen.sent).toBe(2)
})

async function changeUser({ auth }: Session) {
    await (await auth.signOut()).storage
    await auth.signIn(OTHER_EMAIL, PASSWORD)
}

// The second renewal is of the sign-out, beside the open one. The third is the retry of the open one after its lost answer
test.each([
    ['its late answer', answerAfter(10_000), [200, 200], false],
    ['the refusal of its retry', answerLost, [200, 401, 401], true],
])('another user signs in while a renewal is open: %s changes nothing', async (_what, fate, statuses, endsFirst) => {
    const { seen, session, storedToken } = await startWith(fate)
    await untilDone(seen, 1)
    // For a refusal, the session ends here, before the sign-out
    if (endsFirst) {
        await fetch(`${server.url}/api/auth/sign-out`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ refreshToken: storedToken() }),
        })
    }
    await changeUser(session)
    const token = storedToken()
    await advance(REFRESH_TIMEOUT_MS)
    await untilDone(seen, statuses.length)
    await advance(60_000)
    expect(seen.statuses).toEqual(statuses)
    expect(session.auth.user?.email).toBe(OTHER_EMAIL)
    expect(storedToken()).toBe(token)
    // The server knows the session
    expect(await session.auth.listSessions()).not.toEqual([])
})

const signIn = () => signInStep(auth => auth.signIn(EMAIL, PASSWORD))

function startSignIn(...fates: Fate[]) {
    onTestFinished(() => forgetServer(server.url))
    setActiveServer(server.url)
    const seen = giveFates('/api/auth/sign-in', ...fates)
    releaseTimersAtEnd()
    return seen
}

test('a sign-in with an answer after 20 s works, and is sent one time', async () => {
    const seen = startSignIn(answerAfter(20_000))
    const done = signIn()
    await untilDone(seen, 1)
    await advance(20_000)
    await done
    expect(currentSession()?.auth.user?.email).toBe(EMAIL)
    expect(seen.sent).toBe(1)
})

test('a sign-in whose answer never comes tells it, and the next one works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())
    const seen = startSignIn(answerLost)
    let text: string | null = null
    signIn().catch((error: Error) => {
        text = error.message
    })
    await untilDone(seen, 1)
    await advance(29_999)
    expect(text).toBeNull()
    await advance(1)
    await untilPasses(() =>
        expect(text).toBe('The server did not answer. Check your connection and try again.')
    )
    await signIn()
    expect(currentSession()?.auth.user?.email).toBe(EMAIL)
    expect(seen.sent).toBe(2)
})
