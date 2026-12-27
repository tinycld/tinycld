import { openAsBlob, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import {
    uploadFileFromLocalUri,
    uploadFileFromUri,
    uploadFileUri,
} from '@tinycld/core/client/internal/lib/upload-source'
import { currentDb } from '@tinycld/core/client/lib/data'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import { type Files, filesOf, throttleProgress } from '@tinycld/core/client/lib/upload-file'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const MIB = 1024 * 1024

let fileServer: FileServer
let server: TestServer
let second: TestServer

beforeAll(async () => {
    fileServer = await startFileServer()
    server = fileServer.server
    second = await startCoreServer()
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all([fileServer?.stop(), second?.stop()])
})

beforeEach(async () => {
    vi.stubGlobal('XMLHttpRequest', RequestOverFetch)
    setActiveServer(server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
    resetServerReachable()
})

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** The files of the user who is signed in now. */
function files(): Files {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    return filesOf(db)
}

const textFile = (content = 'hello', name = 'note.txt') =>
    new File([content], name, { type: 'text/plain' })

const isUpload = (input: unknown) => String(input).endsWith('/api/files')

/** Answers each upload with the next of `answers`. All other requests go to the server. */
function answerUploads(...answers: (() => Response)[]) {
    const real = globalThis.fetch
    const sent: RequestInit[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!isUpload(input)) return real(input, init)
        init?.signal?.throwIfAborted()
        sent.push(init ?? {})
        const answer = answers.shift()
        if (answer === undefined) throw new Error('no more answers')
        return answer()
    })
    return sent
}

/** The first byte of an upload goes to the server at once, and the rest after `finish`. */
function slowUploads() {
    const real = globalThis.fetch
    const signals: (AbortSignal | null | undefined)[] = []
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!isUpload(input)) return real(input, init)
        const bytes = await new Response(init?.body).bytes()
        const body = new ReadableStream({
            async start(controller) {
                controller.enqueue(bytes.slice(0, 1))
                await finished
                controller.enqueue(bytes.slice(1))
                controller.close()
            },
        })
        signals.push(init?.signal)
        const request = { ...init, body, duplex: 'half' }
        return real(input, request)
    })
    const started = () => untilPasses(() => expect(signals).toHaveLength(1))
    return { signals, finish, started }
}

// `test-server` has the defaults of `files.*`, and does not read them from the environment
const SLOTS_OF_A_USER = 8

/** Takes each upload slot of the signed-in user. The result gives them back. */
async function takeSlots(): Promise<() => Promise<unknown>> {
    const token = await currentSession()?.auth.accessToken()
    const headers = { authorization: `Bearer ${token}` }
    const url = `${server.url}/api/files`
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
    const held = Array.from({ length: SLOTS_OF_A_USER + 1 }, () => {
        const body = new ReadableStream<Uint8Array>({
            async start(controller) {
                controller.enqueue(new Uint8Array(1))
                await finished
                controller.close()
            },
        })
        const request = { method: 'POST', headers, body, duplex: 'half' }
        return fetch(url, request)
    })
    // The first answer is the refusal of the one that found no slot
    expect((await Promise.race(held)).status).toBe(429)
    return () => {
        finish()
        return Promise.all(held)
    }
}

/** A network that lets no sync connection open. */
class SilentSocket extends EventTarget {
    readonly readyState = 0
    send() {}
    close() {}
}

/**
 * Node has no `XMLHttpRequest`, which each upload on web uses. This one sends with the `fetch` of the test. It gives no
 * progress: `progress-fetch.test.ts` has the tests of that.
 */
class RequestOverFetch extends EventTarget {
    readonly upload = new EventTarget()
    readonly headers: Record<string, string> = {}
    status = 0
    responseText = ''
    private url = ''
    private readonly answerHeaders: string[] = []
    private readonly controller = new AbortController()
    open(_method: string, url: string) {
        this.url = url
    }
    setRequestHeader(name: string, value: string) {
        this.headers[name] = value
    }
    getAllResponseHeaders() {
        return this.answerHeaders.join('\r\n')
    }
    abort() {
        this.controller.abort()
        this.dispatchEvent(new Event('abort'))
        this.dispatchEvent(new Event('loadend'))
    }
    async send(body: Blob) {
        const { headers } = this
        const { signal } = this.controller
        try {
            const answer = await fetch(this.url, { method: 'POST', headers, body, signal })
            this.status = answer.status
            for (const [name, value] of answer.headers) {
                this.answerHeaders.push(`${name}: ${value}`)
            }
            this.responseText = await answer.text()
        } catch {
            if (!signal.aborted) this.end('error')
            return
        }
        this.end('load')
    }
    private end(event: 'load' | 'error') {
        this.dispatchEvent(new Event(event))
        this.dispatchEvent(new Event('loadend'))
    }
}

const refusal = (status: number, code: string, headers = {}) =>
    Response.json({ error: { code, message: `the server said ${code}` } }, { status, headers })
const stored = () => Response.json({ id: 'f1', size: 5, type: 'text/plain', name: 'note.txt' })

test('it stores a file, and gives a URL that shows it with no sign-in', async () => {
    const file = await files().uploadFile(textFile('hello', 'año 1.txt'))
    expect(file).toMatchObject({ name: 'año 1.txt', size: 5, type: 'text/plain' })
    const { url, expiresAt } = await files().fileUrl(file.id)
    expect(url.startsWith(`${server.url}/api/files/${file.id}?`)).toBe(true)
    expect(await (await fetch(url)).text()).toBe('hello')
    // The same end as in the signature: one hour
    expect(expiresAt).toBe(Number(new URL(url).searchParams.get('exp')))
    expect(Math.abs((expiresAt ?? 0) - Date.now() - 60 * 60 * 1000)).toBeLessThan(60_000)
})

// `expiresAt` of the answer is for all its URLs, also for one that has no end
test('the URL of a public file has no end', async () => {
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith('/sign')) return real(input, init)
        const urls = { f1: 'https://files.example.com/api/files/f1' }
        return Response.json({ urls, expiresAt: Date.now() + 1000 })
    })
    expect(await files().fileUrl('f1')).toEqual({
        url: `${server.url}/api/files/f1`,
        expiresAt: null,
    })
})

test('a file with no bytes is a file', async () => {
    const file = await files().uploadFile(textFile('', 'empty.txt'))
    expect(file.size).toBe(0)
    const { url } = await files().fileUrl(file.id)
    expect(await (await fetch(url)).text()).toBe('')
})

test('it changes a name that is no name of a file', async () => {
    const nameOf = async (name: string) => (await files().uploadFile(textFile('x', name))).name
    expect(await nameOf('../a\\b/c.txt')).toBe('.._a_b_c.txt')
    expect(await nameOf('a\r\nb\u007f.txt')).toBe('a__b_.txt')
    for (const name of ['', '.', '..']) expect(await nameOf(name)).toBe('file')
    // `File` itself repairs a half of a surrogate pair, but a blob with a name does not
    const half = Object.assign(new Blob(['x']), { name: 'a\ud800.txt' })
    expect((await files().uploadFile(half)).name).toBe('a_.txt')
    // The server takes at most 255 bytes, and `é` has two
    expect(await nameOf(`${'é'.repeat(200)}.txt`)).toBe(`${'é'.repeat(125)}.txt`)
    expect(await nameOf('日本 😀 100%.txt')).toBe('日本 😀 100%.txt')
})

describe('a file over the limit of the server', () => {
    const TOO_LARGE = {
        code: 'too_large',
        message: 'This file is too large. The limit is 100 MB.',
    }
    const tooLarge = () => new File([new Uint8Array(100 * MIB + 1)], 'large.bin')
    const overOneMib = (name = 'over.bin') => new File([new Uint8Array(MIB + 1)], name)
    const isLimits = (input: unknown) => String(input).endsWith('/api/files/limits')

    async function signInAgain() {
        await currentSession()?.auth.signOut()
        await currentSession()?.signIn(OWNER, PASSWORD)
    }

    // The app keeps the limit until a sign-out, so the test before could have left one
    beforeEach(signInAgain)

    /** Counts the requests. `answerLimits` answers the question for the limit, and the server all others. */
    function countRequests(answerLimits?: (init?: RequestInit) => Promise<Response>) {
        const real = globalThis.fetch
        const count = { limits: 0, uploads: 0 }
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            if (isUpload(input)) count.uploads += 1
            if (!isLimits(input)) return real(input, init)
            count.limits += 1
            return answerLimits ? answerLimits(init) : real(input, init)
        })
        return count
    }

    test('is refused before a byte goes out, with one question for uploads at the same time', async () => {
        const count = countRequests()
        const { uploadFile } = files()
        await Promise.all(
            [tooLarge(), tooLarge()].map(file =>
                expect(uploadFile(file)).rejects.toMatchObject(TOO_LARGE)
            )
        )
        expect(count).toEqual({ limits: 1, uploads: 0 })
        expect(await uploadFile(overOneMib())).toMatchObject({ size: MIB + 1 })
        expect(count).toEqual({ limits: 1, uploads: 1 })
    })

    test('goes out when the operator raised the limit after the first question', async () => {
        const limits = [MIB + 1, MIB + 1, 2 * MIB]
        const count = countRequests(async () => Response.json({ maxUploadBytes: limits.shift() }))
        const { uploadFile } = files()
        const larger = () => new File([new Uint8Array(MIB + 2)], 'larger.bin')
        await uploadFile(overOneMib())
        await expect(uploadFile(larger())).rejects.toMatchObject({ code: 'too_large' })
        expect(count).toEqual({ limits: 2, uploads: 1 })
        expect(await uploadFile(larger())).toMatchObject({ size: MIB + 2 })
        // The app keeps the new limit
        await uploadFile(larger())
        expect(count).toEqual({ limits: 3, uploads: 3 })
    })

    test('goes out when the second question for the limit fails', async () => {
        const answers = [
            () => Response.json({ maxUploadBytes: MIB + 1 }),
            () => new Response(null, { status: 500 }),
        ]
        const count = countRequests(async () => {
            const answer = answers.shift()
            if (answer === undefined) throw new Error('no more answers')
            return answer()
        })
        const { uploadFile } = files()
        await uploadFile(overOneMib())
        const larger = new File([new Uint8Array(MIB + 2)], 'larger.bin')
        expect(await uploadFile(larger)).toMatchObject({ size: MIB + 2 })
        expect(count).toEqual({ limits: 2, uploads: 2 })
    })

    // The setting of the server is at least 1 MB
    test('a file of 1 MB fits each server, so the app does not ask', async () => {
        const count = countRequests()
        await files().uploadFile(new File([new Uint8Array(MIB)], 'small.bin'))
        expect(count).toEqual({ limits: 0, uploads: 1 })
    })

    test('each sign-in asks again', async () => {
        const count = countRequests()
        await files().uploadFile(overOneMib())
        await signInAgain()
        await files().uploadFile(overOneMib())
        expect(count.limits).toBe(2)
    })

    test.each([
        ['a refusal', async () => refusal(404, 'not_found')],
        ['an answer with no limit', async () => Response.json({ maxUploadBytes: 'much' })],
        ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('is refused by the server when the limit is not known: %s', async (_, answerLimits) => {
        const count = countRequests(answerLimits)
        // The full body goes out here: the refusal arrives also while the device still sends
        await expect(files().uploadFile(tooLarge())).rejects.toMatchObject(TOO_LARGE)
        expect(count).toEqual({ limits: 1, uploads: 1 })
        expect(useConnectivityStore.getState().isServerReachable).toBe(true)

        // An answer that failed is not kept
        await files().uploadFile(overOneMib())
        expect(count.limits).toBe(2)
    })

    test('a server that gives no limit holds an upload for 10 s only', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const count = countRequests(() => new Promise(() => {}))
        const upload = files().uploadFile(overOneMib())
        await untilPasses(() => expect(count.limits).toBe(1))
        await vi.advanceTimersByTimeAsync(9_000)
        expect(count.uploads).toBe(0)
        await vi.advanceTimersByTimeAsync(1_000)
        expect(await upload).toMatchObject({ size: MIB + 1 })
    })

    test('a cancel ends only its own wait for the limit', async () => {
        const { promise: limits, resolve: giveLimits } = Promise.withResolvers<Response>()
        const count = countRequests(() => limits)
        const controller = new AbortController()
        const { uploadFile } = files()
        const cancelled = uploadFile(overOneMib('cancelled.bin'), { signal: controller.signal })
        const refused = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
        const other = uploadFile(overOneMib('other.bin'))
        await untilPasses(() => expect(count.limits).toBe(1))
        controller.abort()
        await refused
        giveLimits(Response.json({ maxUploadMb: 100, maxUploadBytes: 100 * MIB }))
        expect(await other).toMatchObject({ name: 'other.bin' })
        expect(count).toEqual({ limits: 1, uploads: 1 })
    })
})

// The server closes the connection after it refused a large file, and the refusal itself can be lost
test('an upload that ends while the server still answers is no loss of the server', async () => {
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (isUpload(input)) throw new TypeError('fetch failed')
        return real(input, init)
    })
    for (let turn = 0; turn < 2; turn++) {
        await expect(files().uploadFile(textFile())).rejects.toMatchObject({
            code: 'upload_cut',
            message: 'The upload stopped before its end. Try again, or select a smaller file.',
        })
    }
    expect(useConnectivityStore.getState().isServerReachable).toBe(true)
})

test('it tells a file that cannot be read from a server that cannot be reached', async () => {
    const path = join(fileServer.directory, 'gone.txt')
    writeFileSync(path, 'text')
    const gone = Object.assign(await openAsBlob(path), { name: 'gone.txt' })
    rmSync(path)
    await expect(files().uploadFile(gone)).rejects.toMatchObject({ code: 'file_unreadable' })

    const isReachable = () => useConnectivityStore.getState().isServerReachable
    const lost = [
        () => Promise.reject(new TypeError('Failed to fetch')),
        async () => new Response('<html>', { status: 502 }),
    ]
    for (const answer of lost) {
        resetServerReachable()
        const sent = vi.spyOn(globalThis, 'fetch').mockImplementation(answer)
        // One lost upload is one failure, and the check after it is none
        const first = files().uploadFile(textFile())
        await expect(first).rejects.toBeInstanceOf(ServerUnreachableError)
        expect(isReachable()).toBe(true)
        const next = files().uploadFile(textFile())
        await expect(next).rejects.toBeInstanceOf(ServerUnreachableError)
        expect(isReachable()).toBe(false)
        sent.mockRestore()
    }
})

test('each refusal has its code and a text for the user', async () => {
    const proxy = (status: number) => () => new Response('<html>', { status })
    answerUploads(
        () => refusal(507, 'no_space'),
        () => refusal(408, 'upload_idle'),
        () => refusal(403, 'not_allowed'),
        proxy(413),
        proxy(500),
        proxy(502)
    )
    const errorOf = () => files().uploadFile(textFile())
    await expect(errorOf()).rejects.toMatchObject({
        code: 'no_space',
        message: 'The server has no space left for this file.',
    })
    await expect(errorOf()).rejects.toMatchObject({
        code: 'upload_idle',
        message: 'The upload stopped before its end. Try again.',
    })
    await expect(errorOf()).rejects.toMatchObject({ message: 'the server said not_allowed' })
    await expect(errorOf()).rejects.toMatchObject({
        code: 'too_large',
        message: 'This file is too large.',
    })
    await expect(errorOf()).rejects.toMatchObject({ code: 'server_error' })
    await expect(errorOf()).rejects.toBeInstanceOf(ServerUnreachableError)
})

describe('cancel', () => {
    test('a cancelled upload sends nothing', async () => {
        const sent = answerUploads(stored)
        const upload = files().uploadFile(textFile(), { signal: AbortSignal.abort() })
        await expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        expect(sent).toEqual([])
    })

    test('it ends an upload on the wire, and the server keeps no file of it', async () => {
        const { started } = slowUploads()
        const controller = new AbortController()
        const upload = files().uploadFile(textFile('hello', 'cancelled.txt'), {
            signal: controller.signal,
        })
        const refused = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        await started()
        controller.abort()
        await refused
        expect(useConnectivityStore.getState().isServerReachable).toBe(true)
        vi.restoreAllMocks()
        await files().uploadFile(textFile('x', 'after-cancel.txt'))
        const names = fileServer.namesOwnedBy(currentDb()?.userId)
        expect(names).toContain('after-cancel.txt')
        expect(names).not.toContain('cancelled.txt')
    })

    test('a cancel while it asks if the server is there is a cancel', async () => {
        const controller = new AbortController()
        const upload = files().uploadFile(textFile(), { signal: controller.signal })
        const refused = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        const sent = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
            if (!isUpload(input)) controller.abort()
            throw new TypeError('Failed to fetch')
        })
        await refused
        expect(sent).toHaveBeenCalledTimes(2)
    })

    test('an upload leaves nothing on the signal of the caller', async () => {
        const { signal } = new AbortController()
        const added = vi.spyOn(signal, 'addEventListener')
        const removed = vi.spyOn(signal, 'removeEventListener')
        await files().uploadFile(textFile(), { signal })
        expect(added).toHaveBeenCalled()
        expect(removed).toHaveBeenCalledTimes(added.mock.calls.length)
    })
})

// The server takes 8 of one user, who can have more than one tab
test('at most 4 uploads run at the same time', async () => {
    const real = globalThis.fetch
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
    let running = 0
    const counts: number[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!isUpload(input)) return real(input, init)
        running += 1
        counts.push(running)
        await finished
        const response = await real(input, init)
        running -= 1
        return response
    })
    const names = Array.from({ length: 10 }, (_, index) => `many-${index}.txt`)
    const uploads = Promise.all(names.map(name => files().uploadFile(textFile('x', name))))
    await untilPasses(() => expect(counts).toHaveLength(4))
    // Time for a fifth one, if nothing held it
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(counts).toHaveLength(4)
    finish()
    expect((await uploads).map(({ name }) => name)).toEqual(names)
    expect(Math.max(...counts)).toBe(4)
})

describe('a server that gives no answer', () => {
    /** Counts the requests that `isSilent` holds without end. `isLost` fail at once, and the others go to the server. */
    function holdForEver(isSilent: (url: string) => boolean, isLost = (_url: string) => false) {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const real = globalThis.fetch
        const held = { count: 0 }
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            if (isLost(String(input))) throw new TypeError('Failed to fetch')
            if (!isSilent(String(input))) return real(input, init)
            held.count += 1
            return new Promise(() => {})
        })
        return held
    }

    /** The error of `work` in `result`, when it has one. */
    function watch(work: Promise<unknown>) {
        const result = { error: undefined as unknown }
        work.catch(error => {
            result.error = error
        })
        return result
    }

    test('4 dead uploads without progress end, and the next one goes out', async () => {
        const held = holdForEver(isUpload)
        const dead = Array.from({ length: 4 }, () => watch(files().uploadFile(textFile())))
        const next = watch(files().uploadFile(textFile()))
        await untilPasses(() => expect(held.count).toBe(4))
        await vi.advanceTimersByTimeAsync(119_000)
        expect(dead.map(({ error }) => error)).toEqual([undefined, undefined, undefined, undefined])
        await vi.advanceTimersByTimeAsync(2_000)
        for (const { error } of dead) {
            expect(error).toMatchObject({
                code: 'upload_timeout',
                message: 'The upload took too long and was stopped. Try again on a faster network.',
            })
        }
        await untilPasses(() => expect(held.count).toBe(5))
        await vi.advanceTimersByTimeAsync(121_000)
        expect(next.error).toMatchObject({ code: 'upload_timeout' })
        // A slow line is not a server that is down
        expect(useConnectivityStore.getState().isServerReachable).toBe(true)
    })

    test('the check after a lost upload ends after 1 minute', async () => {
        const held = holdForEver(url => url.endsWith('/api/auth/me'), isUpload)
        const lost = watch(files().uploadFile(textFile()))
        await untilPasses(() => expect(held.count).toBe(1))
        await vi.advanceTimersByTimeAsync(59_000)
        expect(lost.error).toBeUndefined()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(lost.error).toBeInstanceOf(ServerUnreachableError)
    })

    test('the request for a URL ends after 1 minute', async () => {
        const held = holdForEver(url => url.endsWith('/sign'))
        const unsigned = watch(files().fileUrl('f1'))
        await untilPasses(() => expect(held.count).toBe(1))
        await vi.advanceTimersByTimeAsync(59_000)
        expect(unsigned.error).toBeUndefined()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(unsigned.error).toBeInstanceOf(ServerUnreachableError)
    })
})

describe('while the user has too many uploads', () => {
    test('it waits, and then sends the file again', async () => {
        const giveBack = await takeSlots()
        const real = globalThis.fetch
        const statuses: number[] = []
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const response = await real(input, init)
            if (isUpload(input)) statuses.push(response.status)
            return response
        })
        const upload = files().uploadFile(textFile('again', 'again.txt'))
        // The first one only: on a slow machine a second try can be here before the test looks
        await untilPasses(() => expect(statuses[0]).toBe(429))
        await giveBack()
        expect(await upload).toMatchObject({ name: 'again.txt', size: 5 })
        expect(statuses.at(-1)).toBe(200)
    })

    test('it ends the wait at once when the caller cancels', async () => {
        const sent = answerUploads(() => refusal(429, 'too_many_uploads', { 'Retry-After': '10' }))
        const controller = new AbortController()
        const upload = files().uploadFile(textFile(), { signal: controller.signal })
        const refused = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        await untilPasses(() => expect(sent).toHaveLength(1))
        const cancelledAt = Date.now()
        controller.abort()
        await refused
        expect(Date.now() - cancelledAt).toBeLessThan(1_000)
        expect(sent).toHaveLength(1)
    })

    test('it tries 5 times, and does not wait longer than 10 s', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const busy = () => refusal(429, 'too_many_uploads', { 'Retry-After': '600' })
        const sent = answerUploads(...Array.from({ length: 6 }, () => busy))
        const refused = expect(files().uploadFile(textFile())).rejects.toMatchObject({
            code: 'too_many_uploads',
        })
        await untilPasses(() => expect(sent).toHaveLength(1))
        // Four waits of 10 s, and not of 600 s
        await vi.advanceTimersByTimeAsync(41_000)
        await refused
        expect(sent).toHaveLength(5)
    })

    test('it does not send another refusal again', async () => {
        const sent = answerUploads(() => refusal(429, 'too_many_requests', { 'Retry-After': '1' }))
        const upload = files().uploadFile(textFile())
        await expect(upload).rejects.toMatchObject({ code: 'too_many_requests' })
        expect(sent).toHaveLength(1)
    })
})

describe('the user of an upload', () => {
    test('another user who signs in ends it, and gets no file of it', async () => {
        const { signals, finish, started } = slowUploads()
        const upload = files().uploadFile(textFile('of the owner', 'secret.txt'))
        const refused = expect(upload).rejects.toMatchObject({ code: 'other_user' })
        await started()
        const ownerId = currentDb()?.userId
        await currentSession()?.signIn(MEMBER, PASSWORD)
        expect(signals[0]?.aborted).toBe(true)
        finish()
        await refused
        const memberId = currentDb()?.userId
        expect(memberId).not.toBe(ownerId)
        vi.restoreAllMocks()
        await files().uploadFile(textFile('x', 'own.txt'))
        expect(fileServer.namesOwnedBy(memberId)).toEqual(['own.txt'])
        expect(fileServer.namesOwnedBy(ownerId)).not.toContain('secret.txt')
    })

    // The refresh token of the browser is one cookie for all tabs, so another tab can change its user
    test.each([
        { when: 'before the upload', sends: 0, onProgress: undefined },
        { when: 'before the upload, with progress', sends: 0, onProgress: () => {} },
        { when: 'after a 401', sends: 1, onProgress: undefined },
        { when: 'after a 401, with progress', sends: 1, onProgress: () => {} },
    ])('a token renewal that gives another user ends it, $when', async params => {
        // An open sync connection renews the token for its own user, without the cookie. The first `Db` has one.
        await currentSession()?.auth.signOut()
        vi.stubGlobal('WebSocket', SilentSocket)
        await currentSession()?.signIn(OWNER, PASSWORD)
        const ownerId = currentDb()?.userId
        const { uploadFile } = files()
        const otherTab = createAuth({
            url: server.url,
            storage: tokenStorage,
            plainStorage: memoryStorage(),
        })
        await otherTab.signIn(MEMBER, PASSWORD)
        const memberId = otherTab.user?.id
        const real = globalThis.fetch
        let uploads = 0
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            if (!isUpload(input)) return real(input, init)
            uploads += 1
            // A second one goes to the server, which would store it
            return uploads === 1 ? refusal(401, 'token_expired') : real(input, init)
        })
        // The token in memory is old by then
        if (params.sends === 0) {
            vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60 * 1000)
        }
        const file = textFile('of the owner', 'renewed.txt')
        const upload = uploadFile(file, { onProgress: params.onProgress })
        await expect(upload).rejects.toMatchObject({ code: 'other_user' })
        expect(memberId).not.toBe(ownerId)
        // The `Auth` of this tab keeps no session of another user
        expect(currentSession()?.auth.user).toBeNull()
        expect(uploads).toBe(params.sends)
        for (const id of [ownerId, memberId]) {
            expect(fileServer.namesOwnedBy(id)).not.toContain('renewed.txt')
        }
    })

    test('a sign-out ends it in the same call', async () => {
        const { signals, started } = slowUploads()
        const refused = expect(files().uploadFile(textFile())).rejects.toMatchObject({
            code: 'other_user',
        })
        await started()
        const signOut = currentSession()?.auth.signOut()
        expect(signals[0]?.aborted).toBe(true)
        await signOut
        await refused
    })

    test('a change of the server ends it in the same call', async () => {
        const { signals, started } = slowUploads()
        const refused = expect(files().uploadFile(textFile())).rejects.toMatchObject({
            code: 'other_user',
        })
        await started()
        setActiveServer(second.url)
        expect(signals[0]?.aborted).toBe(true)
        await refused
    })

    test('a change of the user ends the wait for a slot', async () => {
        const sent = answerUploads(() => refusal(429, 'too_many_uploads', { 'Retry-After': '10' }))
        const refused = expect(files().uploadFile(textFile())).rejects.toMatchObject({
            code: 'other_user',
        })
        await untilPasses(() => expect(sent).toHaveLength(1))
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await refused
        expect(sent).toHaveLength(1)
    })

    test('the functions of the old user send nothing and give nothing after a change', async () => {
        const old = files()
        const { id } = await old.uploadFile(textFile())
        await currentSession()?.signIn(MEMBER, PASSWORD)
        const sent = vi.spyOn(globalThis, 'fetch')
        await expect(old.uploadFile(textFile())).rejects.toMatchObject({ code: 'other_user' })
        await expect(old.fileUrl(id)).rejects.toMatchObject({ code: 'other_user' })
        expect(sent).not.toHaveBeenCalled()
        // The server gives the URL of a file only to a user who can read it
        await expect(files().fileUrl(id)).rejects.toMatchObject({ code: 'not_found' })
    })

    test('a signed URL that comes after a change of the user does not reach the screen', async () => {
        const { id } = await files().uploadFile(textFile())
        const real = globalThis.fetch
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const response = await real(input, init)
            if (!String(input).endsWith('/sign')) return response
            const answer = await response.json()
            // The answer is there, and the user changes while its body is read
            const late = new Response(null, { status: 200 })
            late.json = async () => {
                await currentSession()?.signIn(MEMBER, PASSWORD)
                return answer
            }
            return late
        })
        await expect(files().fileUrl(id)).rejects.toMatchObject({ code: 'other_user' })
    })

    test('a cached URL goes away with its user', async () => {
        const { id } = await files().uploadFile(textFile())
        const client = currentDb()?.queryClient
        const { fileUrl } = files()
        await client?.fetchQuery({ queryKey: ['file-url', id], queryFn: () => fileUrl(id) })
        expect(client?.getQueryData(['file-url', id])).toMatchObject({
            url: expect.stringContaining(id),
        })
        await currentSession()?.signIn(MEMBER, PASSWORD)
        expect(client?.getQueryData(['file-url', id])).toBeUndefined()
        expect(currentDb()?.queryClient.getQueryData(['file-url', id])).toBeUndefined()
    })
})

test('the log gets no name, no content and no URL', async () => {
    const levels = ['debug', 'info', 'log', 'warn', 'error'] as const
    const spies = levels.map(level => vi.spyOn(console, level).mockImplementation(() => {}))
    const { id } = await files().uploadFile(textFile('private text', 'private name.txt'))
    const { url } = await files().fileUrl(id)
    answerUploads(() => refusal(413, 'too_large'))
    const refused = files().uploadFile(textFile('private text', 'private name.txt'))
    await expect(refused).rejects.toMatchObject({ code: 'too_large' })
    const lines = JSON.stringify(spies.flatMap(({ mock }) => mock.calls))
    for (const secret of ['private', new URL(url).search]) expect(lines).not.toContain(secret)
})

describe('the source of a file on web', () => {
    test('a picker gives files, so there is no URI to wrap', () => {
        expect(() => uploadFileFromUri('blob:x', 'family.jpg', 'image/jpeg')).toThrow(/only native/)
    })

    test('a file has a URI for a preview, which does not become a file again', async () => {
        const uri = uploadFileUri(textFile('hello'))
        const preview = await fetch(uri)
        expect(await preview.text()).toBe('hello')
        const file = uploadFileFromLocalUri(uri, 'avatar.txt', 'text/plain')
        await expect(file).rejects.toThrow(/only native/)
        URL.revokeObjectURL(uri)
    })
})

describe('throttleProgress', () => {
    test('it gives the first and the last step, and the steps between them only sometimes', () => {
        const write = vi.fn()
        const now = vi.spyOn(Date, 'now').mockReturnValue(0)
        const onProgress = throttleProgress(write, 60)
        onProgress(10, 1000)
        onProgress(20, 1000)
        now.mockReturnValue(70)
        onProgress(30, 1000)
        onProgress(1000, 1000)
        expect(write.mock.calls).toEqual([
            [10, 1000],
            [30, 1000],
            [1000, 1000],
        ])
    })

    test('a total that is not known makes no step the last one', () => {
        const write = vi.fn()
        vi.spyOn(Date, 'now').mockReturnValue(0)
        const onProgress = throttleProgress(write, 60)
        onProgress(10, 0)
        onProgress(20, 0)
        expect(write.mock.calls).toEqual([[10, 0]])
    })
})
