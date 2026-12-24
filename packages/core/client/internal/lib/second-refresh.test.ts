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
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const EMAIL = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

function open(storage: TokenStorage): Session {
    const session = openSession({ url: server.url, storage })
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
/** As of a proxy, and it comes also when the client stopped the request. */
const statusAfter =
    (status: number, ms: number): Fate =>
    async send => {
        await send()
        await wait(ms)
        const error = { code: 'invalid_refresh', message: 'late' }
        return Response.json({ error }, { status })
    }

/**
 * Gives each request to `path` its fate, in order, and an answer at once after the last one. Each request reaches the
 * real server. Only the timers of the client are held, so the server has its own real time.
 */
function giveFates(path: string, ...fates: Fate[]) {
    const { fetch } = globalThis
    const seen = { sent: 0, done: 0, statuses: [] as number[], refreshTokens: [] as string[] }
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith(path)) return fetch(input, init)
        const fate = fates[seen.sent] ?? answered
        seen.sent += 1
        const send = async () => {
            const answer = await fetch(input, { ...init, signal: undefined })
            const { refreshToken } = await answer.clone().json()
            seen.statuses.push(answer.status)
            seen.refreshTokens.push(refreshToken)
            seen.done += 1
            return answer
        }
        return fate(send, init?.signal ?? new AbortController().signal)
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
async function startWith(...fates: Fate[]) {
    const kept = memoryStorage()
    let token: string | null = null
    const storage: TokenStorage = {
        get: kept.get,
        set: async (key, value) => {
            token = value
            await kept.set(key, value)
        },
    }
    await open(storage).signIn(EMAIL, PASSWORD)
    const seen = giveFates('/api/auth/refresh', ...fates)
    const session = open(storage)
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
    const { seen, session, storedToken } = await startWith(statusAfter(401, 20_000))
    await untilDone(seen, 1)
    await advance(14_999)
    expect(seen.sent).toBe(1)
    await advance(1)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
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
    ['gets the 502 of a proxy', statusAfter(502, 20_000)],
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

test('a phone that wakes up after the 30 s of the server sends no second renewal beside the first', async () => {
    const { seen, session } = await startWith(answerAfter(16_000))
    await untilDone(seen, 1)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 31_000)
    onTestFinished(() => {
        vi.mocked(Date.now).mockRestore()
    })
    await advance(15_000)
    expect(seen.sent).toBe(1)
    await advance(1_000)
    await untilPasses(() => expect(session.auth.state).toBe('signedIn'))
    expect(seen.sent).toBe(1)
})

// A browser has a lock for this, and a phone has none
test('two sessions that renew with one token at the same time share the requests', async () => {
    vi.stubGlobal('navigator', undefined)
    onTestFinished(() => {
        vi.unstubAllGlobals()
    })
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
