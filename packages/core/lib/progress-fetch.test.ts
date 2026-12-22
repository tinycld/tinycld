// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { currentDb } from '@tinycld/core/lib/data'
import { progressFetch } from '@tinycld/core/lib/progress-fetch'
import { ServerUnreachableError } from '@tinycld/core/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/lib/servers'
import { currentSession } from '@tinycld/core/lib/session'
import { resetServerReachable } from '@tinycld/core/lib/stores/connectivity-store'
import { filesOf } from '@tinycld/core/lib/upload-file'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

// The `XMLHttpRequest` of happy-dom sends real requests, but it gives no event for the progress of an upload. The events
// here come from the test. Only a browser shows the real ones.

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

const Real = XMLHttpRequest

let server: TestServer

beforeAll(async () => {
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

test('an upload with no listener does not use it', async () => {
    const requests = watchRequests()
    await files().uploadFile(file())
    expect(requests).toEqual([])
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
