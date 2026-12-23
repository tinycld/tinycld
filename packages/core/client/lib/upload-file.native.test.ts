import { closeSync, openSync, readSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import {
    type Files,
    filesOf,
    uploadFileFromLocalUri,
    uploadFileFromUri,
} from '@tinycld/core/client/lib/upload-file'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const MIB = 1024 * 1024

// Node cannot load the native modules. The files are real ones on the disk of the test.
const device = vi.hoisted(() => ({
    os: 'ios',
    /** The paths of the files that are open now. */
    open: [] as string[],
    /** Runs before each read of a part. */
    beforeRead: async (_path: string) => {},
    keys: new Map<string, string>(),
}))

vi.mock('one', () => {
    class File {
        readonly size: number
        constructor(readonly path: string) {
            this.size = statSync(path).size
        }
        open() {
            const { path } = this
            const file = openSync(path, 'r')
            device.open.push(path)
            return {
                readBytes: async (length: number) => {
                    await device.beforeRead(path)
                    const bytes = new Uint8Array(length)
                    return bytes.slice(0, readSync(file, bytes))
                },
                close: () => {
                    closeSync(file)
                    device.open.splice(device.open.indexOf(path), 1)
                },
            }
        }
    }
    const FileSystem = { File, FileMode: { ReadOnly: 'r' } }
    return { One: { Storage: localStorage, FileSystem } }
})
vi.mock('react-native', () => ({
    Platform: {
        get OS() {
            return device.os
        },
    },
}))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({
    secureStorage: () => ({
        get: async (key: string) => device.keys.get(key) ?? null,
        set: async (key: string, value: string | null) => {
            if (value === null) device.keys.delete(key)
            else device.keys.set(key, value)
        },
    }),
}))

let fileServer: FileServer

beforeAll(async () => {
    fileServer = await startFileServer()
})

afterAll(async () => {
    setActiveServer(null)
    await fileServer?.stop()
})

beforeEach(async () => {
    device.os = 'ios'
    device.beforeRead = async () => {}
    setActiveServer(fileServer.server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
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

/** A file on the disk. A file of zeros takes no space there. */
function localFile(name: string, content: string | { zeros: number } = name) {
    const path = join(fileServer.directory, name)
    writeFileSync(path, typeof content === 'string' ? content : '')
    if (typeof content !== 'string') truncateSync(path, content.zeros)
    return uploadFileFromUri(path, name, 'text/plain')
}

const isUpload = (input: unknown) => String(input).endsWith('/api/files')

/** Holds the answer of each upload until the test calls the function of its turn in `answers`. */
function holdAnswers() {
    const real = globalThis.fetch
    const answers: (() => void)[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!isUpload(input)) return real(input, init)
        await new Promise<void>((resolve, reject) => {
            answers.push(resolve)
            init?.signal?.addEventListener('abort', () => reject(new Error('cut')))
        })
        return real(input, init)
    })
    const sent = (count: number) => vi.waitFor(() => expect(answers).toHaveLength(count))
    return { answers, sent }
}

/** Time for a request that must not go out. */
const pause = () => new Promise(resolve => setTimeout(resolve, 100))

describe('one upload at a time', () => {
    test('the next file is read after the answer for the one before', async () => {
        const { answers, sent } = holdAnswers()
        const reads: string[] = []
        device.beforeRead = async path => {
            reads.push(path)
        }
        const first = files().uploadFile(localFile('first.txt'))
        const next = files().uploadFile(localFile('next.txt'))
        await sent(1)
        await pause()
        expect(answers).toHaveLength(1)
        expect(reads.filter(path => path.endsWith('next.txt'))).toEqual([])
        answers[0]()
        expect(await first).toMatchObject({ name: 'first.txt', size: 9 })
        await sent(2)
        answers[1]()
        expect(await next).toMatchObject({ name: 'next.txt', size: 8 })
    })

    test('a file that fails gives its place to the next one', async () => {
        const { answers, sent } = holdAnswers()
        const shorter = localFile('shorter.txt')
        truncateSync(join(fileServer.directory, 'shorter.txt'), 1)
        const refused = expect(files().uploadFile(shorter)).rejects.toMatchObject({
            code: 'file_unreadable',
        })
        const next = files().uploadFile(localFile('after-failure.txt'))
        await refused
        await sent(1)
        answers[0]()
        expect(await next).toMatchObject({ name: 'after-failure.txt' })
    })

    test('a cancel ends the wait at once, and the file is not read', async () => {
        const { answers, sent } = holdAnswers()
        const first = files().uploadFile(localFile('running.txt'))
        await sent(1)
        const controller = new AbortController()
        const { signal } = controller
        const waiting = files().uploadFile(localFile('waiting.txt'), { signal })
        const last = files().uploadFile(localFile('last.txt'))
        const refused = expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
        controller.abort()
        await refused
        expect(answers).toHaveLength(1)
        // The one that left the queue takes no place in it
        answers[0]()
        await first
        await sent(2)
        answers[1]()
        expect(await last).toMatchObject({ name: 'last.txt' })
    })

    // The queue is one for the device, so an upload of the old user must not stop the new one
    test('a change of the user ends the uploads of the old one and frees their place', async () => {
        const { answers, sent } = holdAnswers()
        const old = ['old-running.txt', 'old-waiting.txt'].map(name =>
            files().uploadFile(localFile(name))
        )
        const refused = old.map(upload =>
            expect(upload).rejects.toMatchObject({ code: 'other_user' })
        )
        await sent(1)
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await Promise.all(refused)
        const own = files().uploadFile(localFile('new-user.txt'))
        await sent(2)
        answers[1]()
        expect(await own).toMatchObject({ name: 'new-user.txt' })
        expect(fileServer.namesOwnedBy(currentDb()?.userId)).toEqual(['new-user.txt'])
    })

    test('a cancel during the read ends the read', async () => {
        const controller = new AbortController()
        let reads = 0
        device.beforeRead = async () => {
            reads += 1
            controller.abort()
        }
        const large = localFile('large.bin', { zeros: 5 * MIB })
        const upload = files().uploadFile(large, { signal: controller.signal })
        await expect(upload).rejects.toMatchObject({ name: 'AbortError' })
        expect(reads).toBe(1)
        expect(device.open).toEqual([])
    })
})

describe('an upload with no answer', () => {
    // 2 minutes, and 32 s for the 1 MB of the file
    const LIMIT_MS = 152_000

    /** `answer` is what the first upload gets. The others go to the server. */
    function answerFirst(answer: (signal: AbortSignal | null | undefined) => Promise<Response>) {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const real = globalThis.fetch
        const signals: (AbortSignal | null | undefined)[] = []
        vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
            if (!isUpload(input)) return real(input, init)
            signals.push(init?.signal)
            return signals.length === 1 ? answer(init?.signal) : real(input, init)
        })
        return signals
    }

    test.each([
        ['nothing comes', () => new Promise<Response>(() => {})],
        ['only the head comes', async () => new Response(new ReadableStream(), { status: 200 })],
    ])('it ends after its time limit, and the next one goes out: %s', async (_, answer) => {
        const signals = answerFirst(answer)
        const { signal } = new AbortController()
        let isEnded = false
        const silent = files().uploadFile(localFile('silent.bin', { zeros: MIB }), { signal })
        const refused = expect(silent).rejects.toMatchObject({
            code: 'upload_timeout',
            message: 'The upload took too long and was stopped. Try again on a faster network.',
        })
        silent.catch(() => {
            isEnded = true
        })
        const next = files().uploadFile(localFile('after-silence.txt'))
        await vi.waitFor(() => expect(signals).toHaveLength(1))
        await vi.advanceTimersByTimeAsync(LIMIT_MS - 5_000)
        expect(isEnded).toBe(false)
        expect(signals).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(5_000)
        await refused
        // Only the try is cut, and not the signal of the caller
        expect(signals[0]?.aborted).toBe(true)
        expect(signal.aborted).toBe(false)
        expect(await next).toMatchObject({ name: 'after-silence.txt' })
    })

    test('two of them do not make the server count as down', async () => {
        resetServerReachable()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const real = globalThis.fetch
        vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
            isUpload(input) ? new Promise(() => {}) : real(input, init)
        )
        for (const name of ['dead-1.txt', 'dead-2.txt']) {
            const refused = expect(files().uploadFile(localFile(name))).rejects.toMatchObject({
                code: 'upload_timeout',
            })
            await vi.advanceTimersByTimeAsync(LIMIT_MS)
            await refused
        }
        expect(useConnectivityStore.getState().isServerReachable).toBe(true)
    })

    test('a try after a refusal gets the full time again', async () => {
        let error: unknown
        const busy = Response.json(
            { error: { code: 'too_many_uploads', message: '' } },
            { status: 429, headers: { 'Retry-After': '1' } }
        )
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const real = globalThis.fetch
        let tries = 0
        vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
            if (!isUpload(input)) return real(input, init)
            tries += 1
            if (tries > 1) return new Promise(() => {})
            return new Promise(resolve => setTimeout(() => resolve(busy), LIMIT_MS - 10_000))
        })
        files()
            .uploadFile(localFile('again.bin', { zeros: MIB }))
            .catch(cause => {
                error = cause
            })
        await vi.waitFor(() => expect(tries).toBe(1))
        await vi.advanceTimersByTimeAsync(LIMIT_MS - 10_000)
        await vi.advanceTimersByTimeAsync(1_000)
        expect(tries).toBe(2)
        await vi.advanceTimersByTimeAsync(LIMIT_MS - 5_000)
        expect(error).toBeUndefined()
        await vi.advanceTimersByTimeAsync(5_000)
        expect(error).toMatchObject({ code: 'upload_timeout' })
    })
})

describe('the size that a device can send', () => {
    test.each([
        ['android', 50],
        ['ios', 200],
    ])('%s refuses a file over its limit before it reads it', async (os, limit) => {
        device.os = os
        const reads: string[] = []
        device.beforeRead = async path => {
            reads.push(path)
        }
        const { answers, sent } = holdAnswers()
        // The refusal does not wait for its turn
        const running = files().uploadFile(localFile('running.txt'))
        await sent(1)
        reads.length = 0
        const upload = files().uploadFile(localFile('over.bin', { zeros: limit * MIB + 1 }))
        await expect(upload).rejects.toMatchObject({
            code: 'too_large',
            message: `This file is too large for this device. The limit is ${limit} MB.`,
        })
        expect(reads).toEqual([])
        answers[0]()
        await running
    })

    test('a file of exactly the limit goes out', async () => {
        device.os = 'android'
        const file = localFile('limit.bin', { zeros: 50 * MIB })
        expect(await files().uploadFile(file)).toMatchObject({ size: 50 * MIB })
    })
})

test('a URI that the app made is a file again', async () => {
    const path = join(fileServer.directory, 'small.jpg')
    writeFileSync(path, '12345')
    expect(await uploadFileFromLocalUri(path, 'avatar.jpg', 'image/jpeg')).toEqual({
        uri: path,
        name: 'avatar.jpg',
        type: 'image/jpeg',
        size: 5,
    })
})

test('it refuses a file that grew after the choice', async () => {
    const file = localFile('grew.txt', 'short')
    writeFileSync(join(fileServer.directory, 'grew.txt'), 'much longer')
    await expect(files().uploadFile(file)).rejects.toMatchObject({ code: 'file_unreadable' })
    expect(device.open).toEqual([])
})
