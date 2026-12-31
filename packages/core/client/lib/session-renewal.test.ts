import { connect } from '@ferrobase/client'
import { memoryStorage, type TokenStorage } from '@ferrobase/client/auth'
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

// These tests are of native, with the server and the store of a test
vi.mock(
    '@tinycld/core/client/internal/lib/session-fetch',
    () => import('@tinycld/core/client/internal/lib/session-fetch.native')
)

const EMAIL = 'user@tinycld.org'
const OTHER_EMAIL = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    // A phone has no lock between two sessions, as the tabs of a browser have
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
const neverSent: Fate = (_send, signal) => untilStopped(signal)
const cutAfter =
    (ms: number): Fate =>
    async send => {
        await send()
        await wait(ms)
        throw new TypeError('the connection was cut')
    }
/** `answer` takes the place of the one of the server. It comes also when the client stopped the request. */
const replacedAfter =
    (ms: number, answer: () => Response): Fate =>
    async send => {
        await send()
        await wait(ms)
        return answer()
    }
const refusal = (status: number, code: string) => () =>
    Response.json({ error: { code, message: 'refused' } }, { status })
const page = (status: number) => () => new Response('<!doctype html>', { status })

/**
 * Gives each request to `path` its fate, in order, and an answer at once after the last one. Each request reaches the
 * real server. Only the timers of the client are held, so the server has its own real time.
 */
function giveFates(path: string, ...fates: Fate[]) {
    const { fetch } = globalThis
    const seen = {
        sent: 0,
        done: 0,
        statuses: [] as number[],
        refreshTokens: [] as string[],
        signals: [] as AbortSignal[],
    }
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith(path)) return fetch(input, init)
        const fate = fates[seen.sent] ?? answered
        seen.sent += 1
        const signal = init?.signal ?? new AbortController().signal
        seen.signals.push(signal)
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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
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

test('a renewal with an answer after 10 s is sent one time', async () => {
    const { seen, session } = await startWith(answerAfter(10_000))
    await untilDone(seen, 1)
    await advance(9_999)
    expect(session.auth.state).toBe('unknown')
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    await advance(60_000)
    expect(seen.sent).toBe(1)
})

test('a renewal with no answer after 15 s is sent a second time, and the late answer changes nothing', async () => {
    const { seen, session, storedToken } = await startWith(
        replacedAfter(20_000, refusal(401, 'invalid_refresh'))
    )
    await untilDone(seen, 1)
    await advance(14_999)
    expect(seen.sent).toBe(1)
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    // Only the other request is stopped: the client still reads the body of this one
    expect(seen.signals.map(({ aborted }) => aborted)).toEqual([true, false])
    // The server gives the same pair again
    expect(seen.statuses).toEqual([200, 200])
    expect(seen.refreshTokens[1]).toBe(seen.refreshTokens[0])
    await advance(60_000)
    expect(session.auth.state).toBe('signedIn')
    expect(storedToken()).toBe(seen.refreshTokens[0])
    expect(seen.sent).toBe(2)
})

test('a network where each answer needs 20 s keeps the user', async () => {
    const { seen, session } = await startWith(answerAfter(20_000), answerAfter(20_000))
    await untilDone(seen, 1)
    await advance(15_000)
    await untilDone(seen, 2)
    await advance(4_999)
    expect(session.auth.state).toBe('unknown')
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    await advance(60_000)
    expect(seen.sent).toBe(2)
})

test.each([
    ['is cut', cutAfter(20_000)],
    ['gets the 502 of a proxy', replacedAfter(20_000, page(502))],
    ['gets the 401 of a proxy', replacedAfter(20_000, page(401))],
    ['gets a 401 with another code', replacedAfter(20_000, refusal(401, 'proxy_sign_in'))],
    ['gets a page with the status 200', replacedAfter(20_000, page(200))],
])('the first renewal %s while the second is on its way: no third one', async (_what, fate) => {
    const { seen, session } = await startWith(fate, answerAfter(10_000))
    await untilDone(seen, 1)
    await advance(15_000)
    await untilDone(seen, 2)
    await advance(9_999)
    expect(session.auth.state).toBe('unknown')
    expect(seen.sent).toBe(2)
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(2)
})

test('two lost answers end in one more request, and its refusal ends the attempts', async () => {
    const { seen, session, storedToken } = await startWith(answerLost, answerLost)
    await untilDone(seen, 1)
    await advance(15_000)
    await untilDone(seen, 2)
    expect(session.auth.state).toBe('unknown')
    await advance(15_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedOut'))
    expect(seen.statuses).toEqual([200, 200, 401])
    expect(storedToken()).toBeNull()
    await advance(120_000)
    expect(await session.auth.accessToken()).toBeNull()
    expect(seen.sent).toBe(3)
})

test('the user stays signed in when no request reached the server, and the network comes back', async () => {
    const { seen, session } = await startWith(neverSent, neverSent, neverSent)
    await advance(30_000)
    // One at a time from here
    expect(seen.sent).toBe(3)
    await advance(29_999)
    expect(seen.sent).toBe(3)
    expect(session.auth.state).toBe('unknown')
    await advance(1_001)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(4)
})

test('the renewal after one that was cut at once has no second one beside it', async () => {
    const { seen, session } = await startWith(cutAfter(0), answerAfter(20_000))
    await untilDone(seen, 1)
    await advance(0)
    await untilDone(seen, 2)
    await advance(19_999)
    expect(seen.sent).toBe(2)
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(2)
})

test.each([
    ['a phone slept until 29 s after the first one', 29_000, 1],
    ['20 s passed', 20_000, 1],
    ['the clock went back', -5_000, 1],
    // One second for the real time between the first request and this clock
    ['the timer is a little late', 19_000, 2],
])('the time of the second request, when %s', async (_what, passed, count) => {
    const { seen, session } = await startWith(answerAfter(16_000), answerLost)
    await untilDone(seen, 1)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + passed)
    onTestFinished(() => clock.mockRestore())
    await advance(15_000)
    expect(seen.sent).toBe(count)
    clock.mockRestore()
    await advance(1_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(count)
})

test('two sessions that renew with one token at the same time share the requests', async () => {
    const { seen, session, storage } = await startWith(answerLost, answerAfter(5_000))
    const other = open(storage)
    await untilDone(seen, 1)
    await advance(15_000)
    await untilDone(seen, 2)
    await advance(5_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    await untilPasses(() => expect(other.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(2)
})

test('the requests and the connection of a signed-in app share one renewal and its second request', async () => {
    const storage = memoryStorage()
    const { auth } = open(storage)
    await auth.signIn(EMAIL, PASSWORD)
    // The access token lives ten minutes. The clock of this process, not of the server, tells the client that it ends.
    const { now } = Date
    let ahead = 9.5 * 60_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead)
    onTestFinished(() => clock.mockRestore())
    const seen = giveFates('/api/auth/refresh', answerLost, answerAfter(5_000))
    releaseTimersAtEnd()
    const answers = [1, 2].map(() => auth.fetch('/api/core/public-config'))
    const connection = connect({ url: syncUrl(server), auth })
    onTestFinished(() => connection.close())
    await untilDone(seen, 1)
    await advance(15_000)
    await untilDone(seen, 2)
    ahead = 0
    await advance(5_000)
    for (const answer of await Promise.all(answers)) expect(answer.status).toBe(200)
    await untilPasses(() => expect(connection.status()).toBe('open'))
    expect(seen.sent).toBe(2)
})

async function changeUser({ auth }: Session) {
    await (await auth.signOut()).storage
    await auth.signIn(OTHER_EMAIL, PASSWORD)
}

test.each([
    ['the late answer to the first one', [answerAfter(10_000)], [200], false],
    ['the refusal of the second one', [answerLost], [200, 401], true],
])('another user signs in while a renewal is open: %s changes nothing', async (_what, fates, statuses, endsFirst) => {
    const { seen, session, storedToken } = await startWith(...fates)
    await untilDone(seen, 1)
    // The sign-out joins the open renewal, so the server ends the session only after it. For a refusal, it ends here
    if (endsFirst) {
        await fetch(`${server.url}/api/auth/sign-out`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ refreshToken: storedToken() }),
        })
    }
    await changeUser(session)
    const token = storedToken()
    await advance(15_000)
    await untilDone(seen, statuses.length)
    await advance(60_000)
    expect(seen.statuses).toEqual(statuses)
    expect(session.auth.user?.email).toBe(OTHER_EMAIL)
    expect(storedToken()).toBe(token)
    // The server knows the session
    expect(await session.auth.listSessions()).not.toEqual([])
})

test('a renewal with no answer does not take the second request from the next user', async () => {
    const { seen, session, storage } = await startWith(neverSent, neverSent, neverSent, answerLost)
    await advance(30_000)
    expect(seen.sent).toBe(3)
    await changeUser(session)
    const next = open(storage)
    await untilPasses(() => expect(seen.sent).toBe(4))
    await advance(15_000)
    await untilPasses(() => expect(next.auth.user?.email).toBe(OTHER_EMAIL))
    expect(seen.sent).toBe(5)
})

// It must change when G114 closes. The client cannot take back a request that is on its way.
test('KNOWN FAULT of G114: a stopped second renewal that arrives after the time of the server ends a good session', async () => {
    // With no time for the previous token, each arrival is one after that time
    vi.stubEnv('FERROBASE_AUTH_REFRESH_GRACE_SECONDS', '0')
    const strict = await startCoreServer().finally(() => vi.unstubAllEnvs())
    onTestFinished(() => strict.stop())
    const arrival = Promise.withResolvers<void>()
    const { seen, session } = await startOn(strict, answerAfter(16_000), async send => {
        await arrival.promise
        return send()
    })
    await untilDone(seen, 1)
    await advance(16_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(await session.auth.listSessions()).not.toEqual([])
    expect(seen.signals[1]?.aborted).toBe(true)

    arrival.resolve()
    await untilDone(seen, 2)
    expect(seen.statuses).toEqual([200, 401])
    await expect(session.auth.listSessions()).rejects.toMatchObject({ code: 'session_ended' })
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
