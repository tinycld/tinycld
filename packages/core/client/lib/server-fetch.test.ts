import { FerrobaseError } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { reportQueryError } from '@tinycld/core/client/lib/query-errors'
import {
    refusalOf,
    type ServerFetch,
    ServerUnreachableError,
    serverFetchOf,
} from '@tinycld/core/client/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const ROUTE = '/api/notes/export'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

beforeEach(async () => {
    await currentSession()?.signIn(OWNER, PASSWORD)
    resetServerReachable()
})

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const readOnly = (retryAfter = '1') =>
    Response.json(
        { error: { code: 'read_only', message: 'updating' } },
        { status: 503, headers: { 'Retry-After': retryAfter } }
    )

/** Answers the requests with `answers`, in order. The session already has its token. */
function answerWith(...answers: (() => Response | Promise<Response>)[]) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        const next = answers.shift()
        if (next === undefined) throw new Error('no more answers')
        return next()
    })
}

/** The `fetch` that the `Db` of the signed-in user has. */
function fetchOfUser(): ServerFetch {
    const auth = currentSession()?.auth
    if (!auth?.user) throw new Error('nobody is signed in')
    return serverFetchOf({ auth, userId: auth.user.id })
}
const serverFetch: ServerFetch = (path, request) => fetchOfUser()(path, request)

const isReachable = () => useConnectivityStore.getState().isServerReachable

test('it sends the request as the signed-in user, and gives an error status to the caller', async () => {
    const serverFetch = fetchOfUser()
    const own = await serverFetch('/api/auth/sessions')
    expect(own.status).toBe(200)
    // The second answer is of a package that is there, so the first one is for the absent package and not for its route
    for (const [path, message] of [
        ['/api/no-such-package/route', 'no route has this path'],
        ['/api/core/no-such-route', 'no such route'],
    ]) {
        const missing = await serverFetch(path)
        expect(missing.status).toBe(404)
        expect(await missing.json()).toEqual({ error: { code: 'not_found', message } })
    }

    await currentSession()?.auth.signOut()
    await expect(serverFetch('/api/auth/sessions')).rejects.toMatchObject({ code: 'other_user' })
})

test('it asks again after a read-only pause of the server', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const repeatable = { method: 'POST', body: '{}', repeatable: true }
    for (const request of [undefined, { method: 'head' }, repeatable]) {
        const sent = answerWith(readOnly, () => new Response('saved'))
        const answer = serverFetch(ROUTE, request)
        await vi.advanceTimersByTimeAsync(1_000)
        expect((await answer).status).toBe(200)
        expect(sent).toHaveBeenCalledTimes(2)
        sent.mockRestore()
    }
})

// The handler of the route can have sent a mail before a write in it met the pause
test('it does not repeat a request that can change something', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const sent = answerWith(readOnly)
        expect((await serverFetch(ROUTE, { method })).status).toBe(503)
        expect(sent).toHaveBeenCalledTimes(1)
        sent.mockRestore()
    }
})

test('it gives the last answer when the pause does not end, with a body to read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const sent = answerWith(...Array.from({ length: 4 }, () => () => readOnly('600')))
    const answer = serverFetch(ROUTE)
    // A long wait of the server counts as 10 s
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await (await answer).json()).toMatchObject({ error: { code: 'read_only' } })
    expect(sent).toHaveBeenCalledTimes(4)
})

test('it does not ask again for another 503', async () => {
    const sent = answerWith(() => new Response('down', { status: 503 }))
    expect((await serverFetch(ROUTE)).status).toBe(503)
    expect(sent).toHaveBeenCalledTimes(1)
})

test('it does not send a stream again', async () => {
    const sent = answerWith(readOnly)
    const { body } = new Response('text')
    const request = { method: 'POST', body, repeatable: true }
    expect((await serverFetch(ROUTE, request)).status).toBe(503)
    expect(sent).toHaveBeenCalledTimes(1)
})

test('it ends the wait when the caller cancels', async () => {
    const controller = new AbortController()
    const sent = answerWith(() => readOnly('10'))
    const answer = serverFetch(ROUTE, { signal: controller.signal })
    setTimeout(() => controller.abort(), 20)
    expect((await answer).status).toBe(503)
    expect(sent).toHaveBeenCalledTimes(1)
})

test('it does not send the request again after a sign-out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const sent = answerWith(readOnly)
    const answer = serverFetch(ROUTE)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    sent.mockImplementation(async () => new Response(null, { status: 204 }))
    await currentSession()?.auth.signOut()
    const refused = expect(answer).rejects.toMatchObject({ code: 'other_user' })
    await vi.advanceTimersByTimeAsync(1_000)
    await refused
    const routes = sent.mock.calls.filter(([url]) => String(url).endsWith(ROUTE))
    expect(routes).toHaveLength(1)
})

/** The addresses of the requests to `ROUTE` that left the device, with the real server behind them. */
function watchRoute() {
    const real = globalThis.fetch
    const sent: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith(ROUTE)) return real(input, init)
        sent.push(String(input))
        return new Response('ok')
    })
    return sent
}

// The refresh token of the browser is one cookie for all tabs, so another tab can change its user
test('a request does not go out as the user that its own token renewal gives', async () => {
    const serverFetch = fetchOfUser()
    const otherTab = createAuth({
        url: server.url,
        storage: tokenStorage,
        plainStorage: memoryStorage(),
    })
    await otherTab.signIn(MEMBER, PASSWORD)
    const sent = watchRoute()
    // The token in memory is old by then
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60 * 1000)
    const request = serverFetch(ROUTE, { method: 'POST', body: 'of the owner' })
    await expect(request).rejects.toMatchObject({ code: 'other_user' })
    expect(currentSession()?.auth.user?.id).toBe(otherTab.user?.id)
    expect(sent).toEqual([])
})

test('the second request of a mutation does not go out as the next user', async () => {
    const serverFetch = fetchOfUser()
    const sent = watchRoute()
    async function save() {
        await serverFetch(ROUTE, { method: 'POST', body: 'first' })
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await serverFetch(ROUTE, { method: 'POST', body: 'second' })
    }
    await expect(save()).rejects.toMatchObject({ code: 'other_user' })
    expect(sent).toHaveLength(1)
})

/**
 * Makes the renewal of the token with the number `turn` give the member, as a browser whose cookie another tab changed.
 * `answer` is the one of the server for each request to `ROUTE` that leaves the device.
 */
async function renewAsMember(turn: number, answer: () => Response) {
    let memberToken: string | null = null
    const otherTab = createAuth({
        url: server.url,
        storage: {
            get: async () => null,
            set: async (_key, value) => {
                memberToken = value
            },
        },
        plainStorage: memoryStorage(),
    })
    await otherTab.signIn(MEMBER, PASSWORD)
    const real = globalThis.fetch
    const sent: (string | null)[] = []
    let renewals = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        init?.signal?.throwIfAborted()
        if (String(input).endsWith(ROUTE)) {
            sent.push(new Headers(init?.headers).get('authorization'))
            return answer()
        }
        if (!String(input).endsWith('/refresh')) return real(input, init)
        renewals += 1
        if (renewals !== turn) return real(input, init)
        return real(input, { ...init, body: JSON.stringify({ refreshToken: memberToken }) })
    })
    return { sent, memberId: otherTab.user?.id }
}

test('a request does not go out again as the user that a renewal after a 401 gives', async () => {
    const serverFetch = fetchOfUser()
    const expired = () =>
        Response.json({ error: { code: 'token_expired', message: '' } }, { status: 401 })
    const { sent, memberId } = await renewAsMember(1, expired)
    const request = serverFetch(ROUTE, { method: 'POST', body: 'of the owner' })
    await expect(request).rejects.toMatchObject({ code: 'other_user' })
    expect(currentSession()?.auth.user?.id).toBe(memberId)
    expect(sent).toHaveLength(1)
    expect(isReachable()).toBe(true)
})

// Ferrobase judges the end of a token on the clock of the server, so a clock that is only ahead makes no token old. A
// clock that jumps at each read does, and then the token is renewed for each use.
test('a request does not go out as the next user when the clock of the device jumps', async () => {
    const serverFetch = fetchOfUser()
    const { sent, memberId } = await renewAsMember(2, () => new Response('ok'))
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => {
        now += 60 * 60 * 1000
        return now
    })
    const request = serverFetch(ROUTE, { method: 'POST', body: 'of the owner' })
    await expect(request).rejects.toMatchObject({ code: 'other_user' })
    expect(currentSession()?.auth.user?.id).toBe(memberId)
    expect(sent).toEqual([])
})

test('a request rejects when the session ends in the renewal after a 401', async () => {
    const serverFetch = fetchOfUser()
    const real = globalThis.fetch
    const answer = (code: string) =>
        Response.json({ error: { code, message: '' } }, { status: 401 })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (String(input).endsWith(ROUTE)) return answer('token_expired')
        if (String(input).endsWith('/refresh')) return answer('invalid_refresh')
        return real(input, init)
    })
    await expect(serverFetch(ROUTE)).rejects.toMatchObject({ code: 'other_user' })
    expect(currentSession()?.auth.state).toBe('signedOut')
})

test('a sign-out cuts a request on the wire', async () => {
    const serverFetch = fetchOfUser()
    const real = globalThis.fetch
    let isSent = false
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (!String(input).endsWith(ROUTE)) return real(input, init)
        isSent = true
        // It ends only with its signal, as a request that the server does not answer
        return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    })
    const refused = expect(serverFetch(ROUTE)).rejects.toMatchObject({ code: 'other_user' })
    await vi.waitFor(() => expect(isSent).toBe(true))
    await currentSession()?.auth.signOut()
    await refused
    expect(isReachable()).toBe(true)
})

test('a change to another user cuts a request on the wire', async () => {
    const serverFetch = fetchOfUser()
    const auth = currentSession()?.auth
    const ownerId = auth?.user?.id
    const ownerToken = await auth?.accessToken()
    const real = globalThis.fetch
    const sent: (string | null)[] = []
    let signal: AbortSignal | null | undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (!String(input).endsWith(ROUTE)) return real(input, init)
        sent.push(new Headers(init?.headers).get('authorization'))
        signal = init?.signal
        // It ends only with its signal, as a request that the server does not answer
        return new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal?.reason))
        })
    })
    const refused = expect(serverFetch(ROUTE)).rejects.toMatchObject({ code: 'other_user' })
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await currentSession()?.signIn(MEMBER, PASSWORD)
    expect(auth?.user?.id).not.toBe(ownerId)
    expect(signal?.aborted).toBe(true)
    await refused
    // One request, as the owner: nothing went out with the token of the member
    expect(sent).toEqual([`Bearer ${ownerToken}`])
    expect(isReachable()).toBe(true)
})

// Ferrobase still has the user then, and refuses the request itself, with the code `signed_out`
test('a request that begins while a sign-out runs has the code of a gone user', async () => {
    const serverFetch = fetchOfUser()
    const auth = currentSession()?.auth
    let refused: Promise<unknown> = Promise.resolve()
    const stop = auth?.onSignOut(() => {
        expect(auth.state).toBe('signingOut')
        refused = expect(serverFetch(ROUTE)).rejects.toMatchObject({ code: 'other_user' })
        return refused.then(() => {})
    })
    await auth?.signOut()
    stop?.()
    await refused
    expect.assertions(3)
    expect(isReachable()).toBe(true)
})

test('a request that fails leaves nothing on the signal of the caller', async () => {
    answerWith(() => Promise.reject(new TypeError('Failed to fetch')))
    const { signal } = new AbortController()
    const added = vi.spyOn(signal, 'addEventListener')
    const removed = vi.spyOn(signal, 'removeEventListener')
    await expect(serverFetch(ROUTE, { signal })).rejects.toBeInstanceOf(ServerUnreachableError)
    expect(added).toHaveBeenCalledTimes(1)
    expect(removed).toHaveBeenCalledWith('abort', added.mock.calls[0][1])
})

test('the caller can cancel a request, also while it reads the answer', async () => {
    let signal: AbortSignal | null | undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        signal = init?.signal
        return new Response('ok')
    })
    const controller = new AbortController()
    await serverFetch(ROUTE, { signal: controller.signal })
    expect(signal?.aborted).toBe(false)
    controller.abort()
    expect(signal?.aborted).toBe(true)
})

test('two failures in a row make the server unreachable, and an answer ends that', async () => {
    const cause = new TypeError('Failed to fetch')
    const fail = () => Promise.reject(cause)
    answerWith(fail, fail, () => new Response('ok'))
    const error = await serverFetch(ROUTE).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ServerUnreachableError)
    expect((error as Error).cause).toBe(cause)
    expect(isReachable()).toBe(true)
    await expect(serverFetch(ROUTE)).rejects.toBeInstanceOf(ServerUnreachableError)
    expect(isReachable()).toBe(false)
    await serverFetch(ROUTE)
    expect(isReachable()).toBe(true)
})

test('a proxy with no server behind it counts as a failure', async () => {
    const gateway = () => new Response('', { status: 502 })
    answerWith(gateway, gateway)
    await serverFetch(ROUTE)
    expect((await serverFetch(ROUTE)).status).toBe(502)
    expect(isReachable()).toBe(false)
})

test('a request that the caller cancelled is no failure of the server', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    answerWith(
        () => Promise.reject(abort),
        () => Promise.reject(abort)
    )
    const signal = AbortSignal.abort()
    await expect(serverFetch(ROUTE, { signal })).rejects.toBe(abort)
    await expect(serverFetch(ROUTE, { signal })).rejects.toBe(abort)
    expect(isReachable()).toBe(true)
})

test('a request that asks again after a failure counts only when it gets an answer', async () => {
    const repeat = { isRepeatOfFailure: true }
    const failures = [
        () => new Response('<html>', { status: 502 }),
        () => Promise.reject(new TypeError('Failed to fetch')),
    ]
    for (const failure of failures) {
        resetServerReachable()
        answerWith(failure, failure, failure, failure, () => new Response('ok'))
        const ask = (request = {}) => serverFetch(ROUTE, request).catch(() => null)
        await ask(repeat)
        await ask(repeat)
        await ask()
        expect(isReachable()).toBe(true)
        await ask()
        expect(isReachable()).toBe(false)
        await ask(repeat)
        expect(isReachable()).toBe(true)
        vi.restoreAllMocks()
    }
})

test('a cancel does not wait for a renewal of the token, and sends nothing', async () => {
    const serverFetch = fetchOfUser()
    const real = globalThis.fetch
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    const sent: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        sent.push(new URL(String(input)).pathname)
        await held
        return real(input, init)
    })
    // The token in memory is old by then
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60 * 1000)
    const controller = new AbortController()
    const request = serverFetch(ROUTE, { signal: controller.signal })
    const refused = expect(request).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    controller.abort()
    await refused
    expect(isReachable()).toBe(true)
    now.mockRestore()
    release()
    // The renewal itself goes on, for the next request
    expect((await serverFetch('/api/auth/sessions')).status).toBe(200)
    expect(sent).toEqual(['/api/auth/refresh', '/api/auth/sessions'])
})

// A proxy in front of the server has a limit of its own, and its answer has no code of the server
test('a 413 is `too_large`, and the one of a write keeps its own code', async () => {
    const codeOf = async (code: string) => {
        const response = Response.json({ error: { code, message: '' } }, { status: 413 })
        return refusalOf(response, 'The save failed.')
    }
    expect(await codeOf('write_too_large')).toMatchObject({ code: 'write_too_large' })
    expect(await codeOf('server_error')).toMatchObject({ code: 'too_large' })
})

test('only a defect of a query is an error in the log', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lines = vi.spyOn(console, 'info').mockImplementation(() => {})
    const key = ['org-search', 'a text of the user']
    reportQueryError(new FerrobaseError('signed_out', 'No user is signed in'), key)
    reportQueryError(new ServerUnreachableError(new TypeError('Failed to fetch')), key)
    expect(errors).not.toHaveBeenCalled()
    expect(lines).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(lines.mock.calls)).not.toContain('a text of the user')
    const defect = new TypeError('x.split is not a function')
    reportQueryError(defect, key)
    expect(errors).toHaveBeenCalledWith('[query.error]', defect, { query: 'org-search' })
})

test('a query whose file of code did not load is a warning in the log', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const text = 'Failed to fetch dynamically imported module: https://x.test/assets/a.js'
    reportQueryError(new TypeError(text), ['core.help.topic', 'shop:orders'])
    expect(errors).not.toHaveBeenCalled()
    expect(warnings.mock.calls).toEqual([['[query.chunk]', text, { query: 'core.help.topic' }]])
})
