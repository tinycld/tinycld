// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}

import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { currentDb } from '@tinycld/core/client/lib/data'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { resetServerReachable } from '@tinycld/core/client/lib/stores/connectivity-store'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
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

// The `XMLHttpRequest` of happy-dom sends real requests, but it gives no event for the progress of an upload. The events
// here come from the test. Only a browser shows the real ones.

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

const Real = XMLHttpRequest

let server: TestServer

beforeAll(async () => {
    // As a page of the app does
    startSession()
    server = await startCoreServer()
    // With no location the app talks to the active server, and not to the one of the page
    vi.stubGlobal('location', undefined)
    setActiveServer(server.url)
})

afterAll(async () => {
    setActiveServer(null)
    vi.unstubAllGlobals()
    await server?.stop()
})

beforeEach(async () => {
    await currentSession()?.signIn(OWNER, PASSWORD)
    resetServerReachable()
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.stubGlobal('XMLHttpRequest', Real)
})

function files() {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    return filesOf(db)
}

const file = () => new File(['hello'], 'año.txt', { type: 'text/plain' })

/** Keeps each request, and calls `onSend` when one goes out. */
function watchRequests(onSend: (request: XMLHttpRequest) => void = () => {}) {
    const requests: XMLHttpRequest[] = []
    vi.stubGlobal(
        'XMLHttpRequest',
        class extends Real {
            send(body?: XMLHttpRequestBodyInit) {
                requests.push(this)
                super.send(body)
                onSend(this)
            }
        }
    )
    return requests
}

/** A request that the server never answers. */
function holdRequests() {
    const requests: XMLHttpRequest[] = []
    vi.stubGlobal(
        'XMLHttpRequest',
        class extends Real {
            send() {
                requests.push(this)
            }
            abort() {
                this.dispatchEvent(new Event('abort'))
                this.dispatchEvent(new Event('loadend'))
            }
        }
    )
    return requests
}

const step = (loaded: number, lengthComputable = true) =>
    new ProgressEvent('progress', { loaded, total: 5, lengthComputable })

test('it reports the steps of the request, and the end one time', async () => {
    const requests = watchRequests(({ upload }) => {
        upload.dispatchEvent(step(2))
        upload.dispatchEvent(step(3, false))
        upload.dispatchEvent(step(5))
    })
    const onProgress = vi.fn()
    const uploaded = await files().uploadFile(file(), { onProgress })
    expect(uploaded).toMatchObject({ name: 'año.txt', size: 5, type: 'text/plain' })
    expect(requests).toHaveLength(1)
    expect(onProgress.mock.calls).toEqual([
        [2, 5],
        [5, 5],
    ])
})

test('it reports the end when the request gave no step', async () => {
    watchRequests()
    const onProgress = vi.fn()
    await files().uploadFile(file(), { onProgress })
    await files().uploadFile(new File([], 'empty.txt'), { onProgress })
    expect(onProgress.mock.calls).toEqual([
        [5, 5],
        [0, 0],
    ])
})

// The time limit of an upload needs the steps
test('an upload with no listener also uses it', async () => {
    const requests = watchRequests()
    await files().uploadFile(file())
    expect(requests).toHaveLength(1)
})

test('the answer has its status, its headers and its body', async () => {
    const requests = watchRequests()
    const token = await currentSession()?.auth.accessToken()
    const headers = { authorization: `Bearer ${token}` }
    const request = { method: 'POST', headers, body: file(), onUploadProgress: () => {} }
    const response = await progressFetch(`${server.url}/api/files`, request)
    expect(requests).toHaveLength(1)
    expect(response.ok).toBe(true)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toMatchObject({ size: 5, name: 'file' })
})

test('a request with no answer means that the server cannot be reached', async () => {
    const requests = holdRequests()
    const refused = expect(
        files().uploadFile(file(), { onProgress: () => {} })
    ).rejects.toBeInstanceOf(ServerUnreachableError)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    requests[0].dispatchEvent(new Event('error'))
    await refused
})

test.each([
    ['with a listener', () => {}],
    ['with no listener', undefined],
])('it ends 2 minutes after its last progress, and 5 after its last byte: %s', async (_, onProgress) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
        vi.useRealTimers()
    })
    const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000)
    const requests = holdRequests()
    const startUpload = () => {
        const state = { error: undefined as unknown }
        files()
            .uploadFile(file(), { onProgress })
            .catch(error => {
                state.error = error
            })
        return state
    }

    const stalled = startUpload()
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    for (const sent of [1, 2, 3, 4]) {
        await minutes(1.9)
        requests[0].upload.dispatchEvent(step(sent))
    }
    await minutes(1.9)
    expect(stalled.error).toBeUndefined()
    await minutes(0.2)
    expect(stalled.error).toMatchObject({ code: 'upload_timeout' })

    const storing = startUpload()
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    requests[1].upload.dispatchEvent(step(5))
    await minutes(4.9)
    expect(storing.error).toBeUndefined()
    await minutes(0.2)
    expect(storing.error).toMatchObject({ code: 'upload_timeout' })
})

test('a second send in the same try starts at 0, with the 2 minutes of a new upload', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
        vi.useRealTimers()
    })
    const requests = holdRequests()
    const onProgress = vi.fn()
    let error: unknown
    files()
        .uploadFile(file(), { onProgress })
        .catch(cause => {
            error = cause
        })
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    const [first] = requests
    first.upload.dispatchEvent(new ProgressEvent('loadstart'))
    first.upload.dispatchEvent(step(5))
    // The server is read-only for a short time, so the file goes out again
    const answer = JSON.stringify({ error: { code: 'read_only', message: '' } })
    Object.defineProperty(first, 'status', { value: 503 })
    Object.defineProperty(first, 'responseText', { value: answer })
    first.dispatchEvent(new Event('load'))
    first.dispatchEvent(new Event('loadend'))
    await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 5_000 })
    requests[1].upload.dispatchEvent(new ProgressEvent('loadstart'))
    await vi.advanceTimersByTimeAsync(1.9 * 60_000)
    expect(error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(0.2 * 60_000)
    expect(error).toMatchObject({ code: 'upload_timeout' })
    expect(onProgress.mock.calls).toEqual([
        [0, 5],
        [5, 5],
        [0, 5],
    ])
})

test('the server gets more time to store a larger file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
        vi.useRealTimers()
    })
    const mebibytes = 120
    // The limit of the test server is 100 MiB, and `uploadFile` reads the limit with `fetch`
    const limits = Response.json({ maxUploadBytes: mebibytes * 1024 * 1024 })
    const asked = vi.spyOn(globalThis, 'fetch').mockResolvedValue(limits)
    const requests = holdRequests()
    const large = new File([new Uint8Array(mebibytes * 1024 * 1024)], 'large.bin')
    let error: unknown
    files()
        .uploadFile(large)
        .catch(cause => {
            error = cause
        })
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    expect(asked.mock.calls.map(([url]) => String(url))).toEqual([`${server.url}/api/files/limits`])
    requests[0].upload.dispatchEvent(step(5))
    // 5 minutes, and 1 s for each MB
    await vi.advanceTimersByTimeAsync(6.9 * 60_000)
    expect(error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(0.2 * 60_000)
    expect(error).toMatchObject({ code: 'upload_timeout' })
})

test('a listener that throws does not change the result, and gives one line in the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('a defect of the screen')
    const onProgress = () => {
        throw failure
    }
    // One time from the steps of the request, and one time only from the end
    watchRequests(({ upload }) => {
        upload.dispatchEvent(step(2))
        upload.dispatchEvent(step(5))
    })
    expect(await files().uploadFile(file(), { onProgress })).toMatchObject({ size: 5 })
    watchRequests()
    expect(await files().uploadFile(file(), { onProgress })).toMatchObject({ size: 5 })
    expect(logged.mock.calls).toEqual([
        ['[core.upload.progress]', failure],
        ['[core.upload.progress]', failure],
    ])
})

test('the caller can cancel it', async () => {
    const requests = holdRequests()
    const controller = new AbortController()
    const upload = files().uploadFile(file(), { onProgress: () => {}, signal: controller.signal })
    const refused = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    controller.abort()
    await refused
})

test('a sign-out and a change of the user or the server cut it in the same call', async () => {
    const changes = [
        () => currentSession()?.auth.signOut(),
        () => currentSession()?.signIn(MEMBER, PASSWORD),
        () => setActiveServer(null),
    ]
    for (const change of changes) {
        setActiveServer(server.url)
        await currentSession()?.signIn(OWNER, PASSWORD)
        const requests = holdRequests()
        const refused = expect(
            files().uploadFile(file(), { onProgress: () => {} })
        ).rejects.toMatchObject({ code: 'other_user' })
        await vi.waitFor(() => expect(requests).toHaveLength(1))
        const cut = vi.spyOn(requests[0], 'abort')
        // The database of the user closes in the call that changes the user
        let wasCutAtClose = false
        currentDb()?.closed.addEventListener('abort', () => {
            wasCutAtClose = cut.mock.calls.length === 1
        })
        await change()
        await refused
        expect(wasCutAtClose).toBe(true)
        vi.stubGlobal('XMLHttpRequest', Real)
    }
    setActiveServer(server.url)
})

test('it sends the token of its own user', async () => {
    const tokens: string[] = []
    vi.stubGlobal(
        'XMLHttpRequest',
        class extends Real {
            setRequestHeader(name: string, value: string) {
                if (name === 'authorization') tokens.push(value)
                super.setRequestHeader(name, value)
            }
        }
    )
    const token = await currentSession()?.auth.accessToken()
    await files().uploadFile(file(), { onProgress: () => {} })
    expect(tokens).toEqual([`Bearer ${token}`])
})
