import { FerrobaseError } from '@ferrobase/client'
import { reportQueryError } from '@tinycld/core/lib/query-errors'
import { ServerUnreachableError, serverFetch } from '@tinycld/core/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/lib/servers'
import { currentSession } from '@tinycld/core/lib/session'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/lib/stores/connectivity-store'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'
const ROUTE = '/api/pkg/notes/export'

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

const isReachable = () => useConnectivityStore.getState().isServerReachable

test('it sends the request as the signed-in user, and gives an error status to the caller', async () => {
    const own = await serverFetch('/api/auth/sessions')
    expect(own.status).toBe(200)
    const missing = await serverFetch('/api/pkg/no-such-package/route')
    expect(missing.status).toBe(404)

    await currentSession()?.auth.signOut()
    await expect(serverFetch('/api/auth/sessions')).rejects.toMatchObject({ code: 'signed_out' })
})

test('it asks again after a read-only pause of the server', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const sent = answerWith(readOnly, () => Response.json({ saved: true }))
    const answer = serverFetch(ROUTE, { method: 'POST', body: '{}' })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await (await answer).json()).toEqual({ saved: true })
    expect(sent).toHaveBeenCalledTimes(2)
    expect(sent.mock.calls[1][1]).toMatchObject({ method: 'POST', body: '{}' })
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
    expect((await serverFetch(ROUTE, { method: 'POST', body })).status).toBe(503)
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
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await answer).status).toBe(503)
    const routes = sent.mock.calls.filter(([url]) => String(url).endsWith(ROUTE))
    expect(routes).toHaveLength(1)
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

test('only a defect of a query is an error in the log', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lines = vi.spyOn(console, 'info').mockImplementation(() => {})
    const key = ['org-info']
    reportQueryError(new FerrobaseError('signed_out', 'No user is signed in'), key)
    reportQueryError(new ServerUnreachableError(new TypeError('Failed to fetch')), key)
    expect(errors).not.toHaveBeenCalled()
    expect(lines).toHaveBeenCalledTimes(2)
    const defect = new TypeError('x.split is not a function')
    reportQueryError(defect, key)
    expect(errors).toHaveBeenCalledWith('[query.error]', defect, { queryKey: key })
})
