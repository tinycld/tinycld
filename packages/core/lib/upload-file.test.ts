import { globSync, mkdtempSync, openAsBlob, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { text } from 'node:stream/consumers'
import { currentDb } from '@tinycld/core/lib/data'
import { ServerUnreachableError } from '@tinycld/core/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/lib/servers'
import { currentSession } from '@tinycld/core/lib/session'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/lib/stores/connectivity-store'
import { type Files, filesOf, throttleProgress } from '@tinycld/core/lib/upload-file'
import {
    uploadFileFromLocalUri,
    uploadFileFromUri,
    uploadFileUri,
} from '@tinycld/core/lib/upload-source'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const MIB = 1024 * 1024

let server: TestServer
let second: TestServer
// The servers make their data directories here, so a test can read which files a server holds
let temp: string

beforeAll(async () => {
    temp = mkdtempSync(join(tmpdir(), 'tinycld-upload-'))
    vi.stubEnv('TMPDIR', temp)
    server = await startCoreServer()
    // Before the second start, so that the one database in `temp` is the one of `server`
    vi.unstubAllEnvs()
    second = await startCoreServer()
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all([server?.stop(), second?.stop()])
    rmSync(temp, { recursive: true, force: true })
})

beforeEach(async () => {
    setActiveServer(server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
    resetServerReachable()
})

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

/** The files of the user who is signed in now. */
function files(): Files {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    return filesOf(db)
}

const textFile = (content = 'hello', name = 'note.txt') =>
    new File([content], name, { type: 'text/plain' })

/** The names of the files that the server holds for a user, from its database: no route lists them. */
function namesOwnedBy(userId: string | undefined): string[] {
    const [path] = globSync(join(temp, '*/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        const rows = database.prepare('SELECT name FROM _files WHERE owner = ?').all(userId ?? '')
        return rows.map(({ name }) => String(name))
    } finally {
        database.close()
    }
}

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
    const started = () => vi.waitFor(() => expect(signals).toHaveLength(1))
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

/** Declares the size of each upload, and sends no byte of it: the refusal of the size then always arrives. */
function declareUploads() {
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (!isUpload(input)) return real(input, init)
        const size = init?.body instanceof Blob ? init.body.size : 0
        const given = Object.fromEntries(new Headers(init?.headers))
        const headers = { ...given, 'content-length': size }
        return new Promise((resolve, reject) => {
            const sent = request(String(input), { method: 'POST', headers }, answer => {
                const { statusCode: status } = answer
                text(answer).then(body => resolve(new Response(body, { status })), reject)
            })
            sent.on('error', reject)
            sent.flushHeaders()
        })
    })
}

const refusal = (status: number, code: string, headers = {}) =>
    Response.json({ error: { code, message: `the server said ${code}` } }, { status, headers })
const stored = () => Response.json({ id: 'f1', size: 5, type: 'text/plain', name: 'note.txt' })

test('it stores a file, and gives a URL that shows it with no sign-in', async () => {
    const file = await files().uploadFile(textFile('hello', 'año 1.txt'))
    expect(file).toMatchObject({ name: 'año 1.txt', size: 5, type: 'text/plain' })
    const url = await files().fileUrl(file.id)
    expect(url.startsWith(`${server.url}/api/files/${file.id}?`)).toBe(true)
    expect(await (await fetch(url)).text()).toBe('hello')
})

test('a file with no bytes is a file', async () => {
    const file = await files().uploadFile(textFile('', 'empty.txt'))
    expect(file.size).toBe(0)
    expect(await (await fetch(await files().fileUrl(file.id))).text()).toBe('')
})

test('it changes a name that is no name of a file', async () => {
    const nameOf = async (name: string) => (await files().uploadFile(textFile('x', name))).name
    expect(await nameOf('../a\\b/c.txt')).toBe('.._a_b_c.txt')
    expect(await nameOf('a\r\nb\u007f.txt')).toBe('a__b_.txt')
    expect(await nameOf('')).toBe('file')
    // `File` itself repairs a half of a surrogate pair, but a blob with a name does not
    const half = Object.assign(new Blob(['x']), { name: 'a\ud800.txt' })
    expect((await files().uploadFile(half)).name).toBe('a_.txt')
    // The server takes at most 255 bytes, and `é` has two
    expect(await nameOf(`${'é'.repeat(200)}.txt`)).toBe(`${'é'.repeat(125)}.txt`)
    expect(await nameOf('日本 😀 100%.txt')).toBe('日本 😀 100%.txt')
})

test('it says how large a file can be', async () => {
    declareUploads()
    const tooLarge = new File([new Uint8Array(100 * MIB + 1)], 'large.bin')
    await expect(files().uploadFile(tooLarge)).rejects.toMatchObject({
        code: 'too_large',
        message: 'This file is too large. The limit is 100 MB.',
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
        await expect(files().uploadFile(textFile())).rejects.toMatchObject({ code: 'upload_cut' })
    }
    expect(useConnectivityStore.getState().isServerReachable).toBe(true)
})

test('it tells a file that cannot be read from a server that cannot be reached', async () => {
    const path = join(temp, 'gone.txt')
    writeFileSync(path, 'text')
    const gone = Object.assign(await openAsBlob(path), { name: 'gone.txt' })
    rmSync(path)
    await expect(files().uploadFile(gone)).rejects.toMatchObject({ code: 'file_unreadable' })

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    const upload = files().uploadFile(textFile())
    await expect(upload).rejects.toBeInstanceOf(ServerUnreachableError)
    await expect(files().uploadFile(textFile())).rejects.toBeInstanceOf(ServerUnreachableError)
    expect(useConnectivityStore.getState().isServerReachable).toBe(false)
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
        const names = namesOwnedBy(currentDb()?.userId)
        expect(names).toContain('after-cancel.txt')
        expect(names).not.toContain('cancelled.txt')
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

describe('while the user has too many uploads', () => {
    test('it waits, and then sends the file again', async () => {
        const giveBack = await takeSlots()
        const sent = vi.spyOn(globalThis, 'fetch')
        const uploads = () => sent.mock.calls.filter(([url]) => isUpload(url))
        const upload = files().uploadFile(textFile('again', 'again.txt'))
        await vi.waitFor(() => expect(uploads()).toHaveLength(1))
        await giveBack()
        expect(await upload).toMatchObject({ name: 'again.txt', size: 5 })
        expect(uploads().length).toBeGreaterThan(1)
    })

    test('it ends the wait at once when the caller cancels', async () => {
        const sent = answerUploads(() => refusal(429, 'too_many_uploads', { 'Retry-After': '10' }))
        const controller = new AbortController()
        const upload = files().uploadFile(textFile(), { signal: controller.signal })
        const refused = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        await vi.waitFor(() => expect(sent).toHaveLength(1))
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
        await vi.waitFor(() => expect(sent).toHaveLength(1))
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
        expect(namesOwnedBy(memberId)).toEqual(['own.txt'])
        expect(namesOwnedBy(ownerId)).not.toContain('secret.txt')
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
        await vi.waitFor(() => expect(sent).toHaveLength(1))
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
        expect(client?.getQueryData(['file-url', id])).toContain(id)
        await currentSession()?.signIn(MEMBER, PASSWORD)
        expect(client?.getQueryData(['file-url', id])).toBeUndefined()
        expect(currentDb()?.queryClient.getQueryData(['file-url', id])).toBeUndefined()
    })
})

test('the log gets no name, no content and no URL', async () => {
    const levels = ['debug', 'info', 'log', 'warn', 'error'] as const
    const spies = levels.map(level => vi.spyOn(console, level).mockImplementation(() => {}))
    const { id } = await files().uploadFile(textFile('private text', 'private name.txt'))
    const url = await files().fileUrl(id)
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

    test('a file has a URI for a preview, and a URI of the app becomes a file again', async () => {
        const uri = uploadFileUri(textFile('hello'))
        const file = await uploadFileFromLocalUri(uri, 'avatar.txt', 'text/plain')
        URL.revokeObjectURL(uri)
        expect(file).toMatchObject({ name: 'avatar.txt', type: 'text/plain', size: 5 })
        expect(await files().uploadFile(file)).toMatchObject({ name: 'avatar.txt', size: 5 })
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
