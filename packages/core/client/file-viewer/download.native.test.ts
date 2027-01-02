import {
    appendFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cleanup, renderHook } from '@testing-library/react'
import { downloadFile, downloadFromUrl } from '@tinycld/core/client/file-viewer/download'
import { PdfNotOnDevice, showPdfFile } from '@tinycld/core/client/internal/file-viewer/pdf-file'
import { usePdfFile } from '@tinycld/core/client/internal/file-viewer/use-pdf-file'
import { removeViewedFiles } from '@tinycld/core/client/internal/lib/device-file'
import { TooLargeForDevice } from '@tinycld/core/client/internal/lib/download-answer'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb } from '@tinycld/core/client/lib/data'
import { saveFile } from '@tinycld/core/client/lib/save-file'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import { Window } from 'happy-dom'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const MIB = 1024 * 1024
const HOUR_MS = 60 * 60 * 1000

// Node cannot load the native modules. The files are real ones on the disk of the test.
const device = vi.hoisted(() => ({
    os: 'ios',
    cache: '',
    keys: new Map<string, string>(),
    /** The number of bytes of each write. */
    writes: [] as number[],
    openHandles: 0,
    failWrite: false,
    failClose: false,
    /** What the share sheet does with a file. It is open until the promise ends. */
    sheet: async (_uri: string): Promise<unknown> => ({ completed: true }),
    appState: 'active',
    appListeners: new Set<(state: string) => void>(),
}))

vi.mock('one', () => {
    class Entry {
        readonly uri: string
        constructor(...parts: (string | Entry)[]) {
            const [first, ...names] = parts.map(part =>
                typeof part === 'string' ? part : part.uri
            )
            this.uri = [first, ...names.map(encodeURIComponent)].join('/')
        }
        get path() {
            return fileURLToPath(this.uri)
        }
        get name() {
            return basename(this.path)
        }
        delete() {
            rmSync(this.path, { recursive: true })
        }
    }
    class File extends Entry {
        create() {
            writeFileSync(this.path, '', { flag: 'wx' })
        }
        open() {
            const { path } = this
            device.openHandles += 1
            return {
                writeBytes: async (bytes: Uint8Array) => {
                    if (device.failWrite) throw new Error(`No space for ${path}`)
                    device.writes.push(bytes.length)
                    appendFileSync(path, bytes)
                },
                close: () => {
                    device.openHandles -= 1
                    if (device.failClose) throw new Error(`No space for ${path}`)
                },
            }
        }
        async write(bytes: Uint8Array) {
            writeFileSync(this.path, bytes)
        }
    }
    class Directory extends Entry {
        get exists() {
            return existsSync(this.path)
        }
        create(options?: { idempotent?: boolean }) {
            mkdirSync(this.path, { recursive: options?.idempotent })
        }
        list() {
            return readdirSync(this.path, { withFileTypes: true }).map(entry =>
                entry.isDirectory() ? new Directory(this, entry.name) : new File(this, entry.name)
            )
        }
    }
    const Paths = {
        get cache() {
            return new Directory(pathToFileURL(device.cache).href)
        },
    }
    const FileSystem = { File, Directory, Paths, FileMode: { WriteOnly: 'w' } }
    const Share = { share: ([{ value }]: { value: string }[]) => device.sheet(value) }
    return { One: { Storage: localStorage, FileSystem, Share } }
})
vi.mock('react-native', () => ({
    Platform: {
        get OS() {
            return device.os
        },
    },
    AppState: {
        get currentState() {
            return device.appState
        },
        addEventListener: (_event: string, listener: (state: string) => void) => {
            device.appListeners.add(listener)
            return { remove: () => device.appListeners.delete(listener) }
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
let other: Server
/** The answer of the second server, for what the real one does not do. */
let answer: (response: ServerResponse, request: IncomingMessage) => void
let notices: ErrorNotice[]
let stopNotices: () => void
let logged: string[]
let shared: { path: string; bytes: Buffer }[]

const otherUrl = () =>
    `http://127.0.0.1:${(other.address() as AddressInfo).port}/f?exp=1&sig=topsecret`

beforeAll(async () => {
    fileServer = await startFileServer()
    other = createServer((request, response) => answer(response, request))
    await new Promise<void>(resolve => {
        other.listen(0, '127.0.0.1', resolve)
    })
})

afterAll(async () => {
    setActiveServer(null)
    other.closeAllConnections()
    other.close()
    await fileServer?.stop()
})

beforeEach(async () => {
    device.cache = mkdtempSync(join(tmpdir(), 'tinycld-cache-'))
    device.os = 'ios'
    device.writes = []
    device.failWrite = false
    device.failClose = false
    device.appState = 'active'
    shared = []
    device.sheet = async uri => {
        const path = fileURLToPath(uri)
        shared.push({ path, bytes: readFileSync(path) })
        return { completed: true }
    }
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
    logged = []
    for (const level of ['debug', 'info', 'warn', 'error', 'log'] as const) {
        vi.spyOn(console, level).mockImplementation((...parts) => {
            logged.push(parts.map(String).join(' '))
        })
    }
    setActiveServer(fileServer.server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
})

afterEach(() => {
    stopNotices()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(device.cache, { recursive: true, force: true })
})

const folders = () => readdirSync(device.cache)

async function stored(bytes: Uint8Array<ArrayBuffer>, name = 'a.bin') {
    const db = currentDb()
    if (db === null) throw new Error('Nobody is signed in')
    const file = await filesOf(db).uploadFile(new File([bytes], name))
    return { fileId: file.id, displayName: name, mimeType: file.type, size: file.size }
}

const sizeUntil = (range: string) => Number(/^bytes=(\d+)-/.exec(range)?.[1])

function sendRange(response: ServerResponse, bytes: Buffer, range: string, tag = '"1"') {
    const start = sizeUntil(range)
    const part = bytes.subarray(start, start + 8 * MIB)
    const ContentRange = `bytes ${start}-${start + part.length - 1}/${bytes.length}`
    response.writeHead(206, { 'Content-Range': ContentRange, ETag: tag })
    response.end(part)
}

/** A sheet that stays open until the test closes it. */
function holdSheets() {
    const opened: { path: string; close: () => void }[] = []
    device.sheet = uri =>
        new Promise(resolve => {
            const close = () => resolve({ completed: true })
            opened.push({ path: fileURLToPath(uri), close })
        })
    const open = (count: number) => vi.waitFor(() => expect(opened).toHaveLength(count))
    return { opened, open }
}

describe('a download', () => {
    test('goes to the disk in parts, and the share sheet gets it under its own name', async () => {
        const bytes = new Uint8Array(5 * MIB).map((_, index) => index % 251)
        await downloadFile(await stored(bytes, 'Übersicht 100% #1?.bin'))
        expect(shared).toHaveLength(1)
        expect(shared[0].bytes.equals(bytes)).toBe(true)
        expect(basename(shared[0].path)).toBe('Übersicht 100% #1?.bin')
        expect(Math.max(...device.writes)).toBeLessThan(2 * MIB)
        expect(device.openHandles).toBe(0)
        expect(notices).toEqual([])
    })

    test('asks for the next part only after the last one is on the disk', async () => {
        const bytes = Buffer.from(new Uint8Array(20 * MIB).map((_, index) => index % 251))
        const asked: string[] = []
        answer = (response, request) => {
            const range = String(request.headers.range)
            asked.push(range)
            expect(device.writes.reduce((sum, size) => sum + size, 0)).toBe(sizeUntil(range))
            sendRange(response, bytes, range)
        }
        await downloadFromUrl(otherUrl(), 'a.bin', '')
        expect(asked).toEqual([
            'bytes=0-8388607',
            'bytes=8388608-16777215',
            'bytes=16777216-25165823',
        ])
        expect(shared[0].bytes.equals(bytes)).toBe(true)
        expect(notices).toEqual([])
    })

    test('of a stored file gets a new address for each part', async () => {
        const source = await stored(new Uint8Array(20 * MIB))
        const requests = vi.spyOn(globalThis, 'fetch')
        await downloadFile(source)
        const paths = requests.mock.calls.map(([input]) => new URL(String(input)).pathname)
        const part = `/api/files/${source.fileId}`
        expect(paths).toEqual(Array(3).fill(['/api/files/sign', part]).flat())
        expect(shared[0].bytes).toHaveLength(20 * MIB)
    })

    test('takes a full answer that iOS decoded, whose length is another one', async () => {
        const headers = { 'Content-Length': '2', 'Content-Encoding': 'gzip' }
        vi.stubGlobal('fetch', async () => new Response('abc', { headers }))
        await downloadFromUrl('https://x.test/f', 'a.txt', 'text/plain')
        expect(shared[0].bytes.toString()).toBe('abc')
    })

    test('ends after a last part that is full', async () => {
        const bytes = new Uint8Array(8 * MIB).fill(7)
        await downloadFile(await stored(bytes))
        expect(shared[0].bytes.equals(bytes)).toBe(true)
        expect(notices).toEqual([])
    })

    test('of an empty file gives an empty file', async () => {
        answer = response => {
            response.writeHead(416, { 'Content-Range': 'bytes */0' })
            response.end()
        }
        await downloadFromUrl(otherUrl(), 'a.txt', 'text/plain')
        expect(shared[0].bytes).toHaveLength(0)
        expect(notices).toEqual([])
    })

    test('ends when the sheet closes', async () => {
        const { opened, open } = holdSheets()
        let isDone = false
        const download = downloadFile(await stored(new Uint8Array([1]))).then(() => {
            isDone = true
        })
        await open(1)
        expect(isDone).toBe(false)
        opened[0].close()
        await download
    })

    test('stays in its directory with each name, and has the extension of its type', async () => {
        const source = await stored(new Uint8Array([1]))
        for (const displayName of ['../../evil', '..', '/etc/passwd', 'a\\..\\b']) {
            await downloadFile({ ...source, displayName, mimeType: 'application/pdf' })
        }
        expect(shared.map(({ path }) => basename(path))).toEqual([
            '.._.._evil.pdf',
            'file.pdf',
            '_etc_passwd.pdf',
            'a_.._b.pdf',
        ])
        for (const { path } of shared) {
            expect(basename(join(path, '../..'))).toBe(basename(device.cache))
        }
        expect(folders()).toHaveLength(4)
    })

    test('of a file with an address of its own needs no user', async () => {
        const session = currentSession()
        if (session) await signOutOf(session.auth)
        expect(currentDb()).toBeNull()
        answer = response => response.end('hello')
        const file = { fileId: '', displayName: 'a.txt', mimeType: 'text/plain', size: 5 }
        await downloadFile({ ...file, url: otherUrl() })
        expect(shared[0].bytes.toString()).toBe('hello')
        expect(notices).toEqual([])
    })
})

describe('a download that fails', () => {
    async function failure(download: Promise<void>) {
        await download
        expect(shared).toEqual([])
        expect(folders()).toEqual([])
        expect(device.openHandles).toBe(0)
        expect(notices).toHaveLength(1)
        expect([...logged, JSON.stringify(notices)].join('\n')).not.toMatch(/topsecret|sig=/)
        return notices[0].body
    }

    test('tells the user one time that the file is not there', async () => {
        const source = { fileId: 'none', displayName: 'a', mimeType: '', size: 1 }
        expect(await failure(downloadFile(source))).toBe('This file is not available.')
    })

    test('tells it also for an address that has ended', async () => {
        const url = `${fileServer.server.url}/api/files/none?exp=1&sig=topsecret`
        const text = 'This file is not available.'
        expect(await failure(downloadFromUrl(url, 'a', ''))).toBe(text)
    })

    test('shows the text of a refusal of a route', async () => {
        const message = 'This link has reached its download limit.'
        answer = response => {
            response.writeHead(429, { 'Content-Type': 'application/json' })
            response.end(JSON.stringify({ error: { code: 'download_limit', message } }))
        }
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(message)
    })

    test('leaves no part of a file that was cut', async () => {
        answer = response => {
            response.writeHead(200, { 'Content-Length': 100 })
            response.write('abc', () => response.destroy())
        }
        const text = 'The server could not be reached.'
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(text)
    })

    const CHANGED = 'The file changed during the download. Try again.'
    const SIZE = 9 * MIB
    const SECOND_RANGE = { 'Content-Range': `bytes ${8 * MIB}-${SIZE - 1}/${SIZE}` }
    /** The headers of a right second part. */
    const SECOND = { ...SECOND_RANGE, ETag: '"1"' }

    /** The first part of 9 MB is right, and `second` answers for the second one. */
    const answerSecond = (
        second: (response: ServerResponse) => void,
        firstHeaders: Record<string, string> = { ETag: '"1"' }
    ) => {
        answer = (response, request) => {
            if (sizeUntil(String(request.headers.range)) > 0) {
                second(response)
                return
            }
            const range = { 'Content-Range': `bytes 0-${8 * MIB - 1}/${SIZE}` }
            response.writeHead(206, { ...range, ...firstHeaders })
            response.end(Buffer.alloc(8 * MIB))
        }
    }

    test.each([
        ['with the full file', 200, {}, SIZE],
        [
            'from another start',
            206,
            { 'Content-Range': `bytes ${8 * MIB - 1}-${SIZE - 1}/${SIZE}` },
            MIB,
        ],
        ['with no range', 206, { 'Content-Range': '' }, MIB],
        ['with too few bytes', 206, {}, MIB - 1],
        ['with too many bytes', 206, {}, MIB + 1],
        ['of a file of another size', 206, { 'Content-Range': `${SECOND['Content-Range']}0` }, MIB],
        ['with another tag', 206, { ETag: '"2"' }, MIB],
    ])('never joins a second part %s', async (_case, status, headers, bytes) => {
        answerSecond(response => {
            response.writeHead(status, { ...SECOND, ...headers })
            response.end(Buffer.alloc(bytes))
        })
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(CHANGED)
    })

    test('takes no byte over the size that the part tells', async () => {
        answerSecond(response => {
            response.writeHead(206, SECOND)
            for (let sent = 0; sent < 3; sent++) response.write(Buffer.alloc(MIB))
            response.end()
        })
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(CHANGED)
        const onDisk = device.writes.reduce((sum, size) => sum + size, 0)
        expect(onDisk).toBeLessThanOrEqual(SIZE)
    })

    test('takes no part that is larger than the app asked', async () => {
        answer = response => {
            const range = { 'Content-Range': `bytes 0-${SIZE - 1}/${SIZE}` }
            response.writeHead(206, { ...range, ETag: '"1"' })
            response.end(Buffer.alloc(SIZE))
        }
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(CHANGED)
        expect(device.writes).toEqual([])
    })

    const DATE = { 'Last-Modified': 'Wed, 23 Dec 2026 10:00:00 GMT' }
    const LATER = { 'Last-Modified': 'Wed, 23 Dec 2026 11:00:00 GMT' }
    /** Two parts with no tag. */
    const answerWith = (first: Record<string, string>, second: Record<string, string>) =>
        answerSecond(response => {
            response.writeHead(206, { ...SECOND_RANGE, ...second })
            response.end(Buffer.alloc(MIB))
        }, first)

    test.each([
        ['another date', DATE, LATER],
        ['no date', {}, {}],
    ])('never joins two parts with no tag and with %s', async (_case, first, second) => {
        answerWith(first, second)
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(CHANGED)
    })

    test('does not come for two parts with no tag and with the same date', async () => {
        answerWith(DATE, DATE)
        await downloadFromUrl(otherUrl(), 'a', '')
        expect(shared[0].bytes).toHaveLength(SIZE)
        expect(notices).toEqual([])
    })

    test('shows a refusal of the second part', async () => {
        const message = 'You cannot read this file.'
        answerSecond(response => {
            response.writeHead(403, { 'Content-Type': 'application/json' })
            response.end(JSON.stringify({ error: { code: 'rule_denied', message } }))
        })
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(message)
    })

    test('says that the disk is full at the second part', async () => {
        answerSecond(response => {
            device.failWrite = true
            response.writeHead(206, SECOND)
            response.end(Buffer.alloc(MIB))
        })
        const text = 'The file could not be saved on this device.'
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(text)
    })

    test('says it when the file does not close', async () => {
        device.failClose = true
        const text = 'The file could not be saved on this device.'
        expect(await failure(downloadFile(await stored(new Uint8Array([1]))))).toBe(text)
    })

    test('keeps the first error when the file does not close after it', async () => {
        device.failClose = true
        answer = response => {
            response.writeHead(200, { 'Content-Length': 100 })
            response.write('abc', () => response.destroy())
        }
        const text = 'The server could not be reached.'
        expect(await failure(downloadFromUrl(otherUrl(), 'a', ''))).toBe(text)
        expect(logged.join('\n')).toContain('did not close')
    })

    // The network client of Node refuses such an answer itself, and that of a phone does not always do it
    test('takes no full answer that is shorter than its length', async () => {
        const headers = { 'Content-Length': '100' }
        vi.stubGlobal('fetch', async () => new Response('abc', { headers }))
        const text = 'The server could not be reached.'
        expect(await failure(downloadFromUrl('https://x.test/f', 'a', ''))).toBe(text)
    })

    test('ends when the server sends nothing for 2 minutes', async () => {
        let isAsked = false
        answer = response => {
            response.writeHead(200)
            response.write('abc')
            isAsked = true
        }
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const download = failure(downloadFromUrl(otherUrl(), 'a', ''))
        while (!isAsked || device.writes.length === 0) await new Promise(setImmediate)
        await vi.advanceTimersByTimeAsync(2 * 60_000)
        expect(await download).toMatch('took too long')
    })

    test('says that the disk is the cause, and the log has no name of the file', async () => {
        device.failWrite = true
        const source = await stored(new Uint8Array([1]), 'salary.txt')
        const text = 'The file could not be saved on this device.'
        expect(await failure(downloadFile(source))).toBe(text)
        expect(logged.join('\n')).toContain('core.device-file')
        expect(logged.join('\n')).not.toContain('salary')
    })

    test('says nothing after a change of the user, and opens no sheet', async () => {
        let isAsked = false
        answer = response => {
            response.write('abc')
            isAsked = true
        }
        const download = downloadFromUrl(otherUrl(), 'a', '')
        await vi.waitFor(() => expect(isAsked).toBe(true))
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await download
        expect([shared, notices, folders()]).toEqual([[], [], []])
    })
})

describe('the memory of Android', () => {
    const TOO_LARGE = 'This file is too large to download on this device. Open it on a computer.'
    const download = () => downloadFromUrl(otherUrl(), 'a.bin', '')
    /** The number of bytes on the disk at each collection. */
    let collections: number[]

    beforeEach(() => {
        device.os = 'android'
        collections = []
        const written = () => device.writes.reduce((sum, size) => sum + size, 0)
        vi.stubGlobal('gc', () => collections.push(written()))
    })

    const sendParts = (size: number) => {
        const bytes = Buffer.alloc(size, 7)
        answer = (response, request) => sendRange(response, bytes, String(request.headers.range))
    }

    test('is free again after each part', async () => {
        sendParts(20 * MIB)
        await download()
        expect(collections).toEqual([8 * MIB, 16 * MIB, 20 * MIB])
        expect(shared[0].bytes).toHaveLength(20 * MIB)
        expect(notices).toEqual([])
    })

    test('needs no collection on iOS, and a full answer has no limit there', async () => {
        device.os = 'ios'
        answer = response => response.end(Buffer.alloc(9 * MIB))
        await download()
        expect(shared[0].bytes).toHaveLength(9 * MIB)
        expect(collections).toEqual([])
    })

    test('a full answer of 8 MB is permitted', async () => {
        answer = response => response.end(Buffer.alloc(8 * MIB))
        await download()
        expect(shared[0].bytes).toHaveLength(8 * MIB)
    })

    test('a larger full answer is refused before the first byte goes to the disk', async () => {
        let isClosed = false
        answer = response => {
            response.on('close', () => {
                isClosed = true
            })
            response.writeHead(200, { 'Content-Length': 8 * MIB + 1 })
            response.write('abc')
        }
        await download()
        expect(notices.map(({ body }) => body)).toEqual([TOO_LARGE])
        expect([device.writes, shared, folders()]).toEqual([[], [], []])
        // The rest of the answer must not come into the memory
        await vi.waitFor(() => expect(isClosed).toBe(true))
    })

    test('a full answer that does not tell its size stops at the same number of bytes', async () => {
        answer = response => {
            response.writeHead(200)
            for (let sent = 0; sent < 12; sent++) response.write(Buffer.alloc(MIB))
            response.end()
        }
        await download()
        expect(notices.map(({ body }) => body)).toEqual([TOO_LARGE])
        const onDisk = device.writes.reduce((sum, size) => sum + size, 0)
        expect(onDisk).toBeGreaterThan(7 * MIB)
        expect(onDisk).toBeLessThanOrEqual(8 * MIB)
        expect([shared, folders()]).toEqual([[], []])
    })

    // The client of Android removes the header when it decodes, and the one of iOS keeps it (the test above)
    test.each([
        ['a full answer', 200, {}],
        ['a part', 206, { 'Content-Range': 'bytes 0-2/3', ETag: '"1"' }],
    ])('%s that is still compressed is refused', async (_case, status, range) => {
        const headers = { 'Content-Encoding': 'br', ...range }
        vi.stubGlobal('fetch', async () => new Response('abc', { status, headers }))
        await download()
        expect(notices.map(({ body }) => body)).toEqual([
            'The server sent this file in a form that the app cannot read.',
        ])
        expect([device.writes, shared, folders()]).toEqual([[], [], []])
    })

    test('an engine with no collection gets only a small file', async () => {
        vi.stubGlobal('gc', undefined)
        sendParts(8 * MIB)
        await download()
        expect(shared).toHaveLength(1)
        sendParts(8 * MIB + 1)
        await download()
        expect(shared).toHaveLength(1)
        expect(notices.map(({ body }) => body)).toEqual([TOO_LARGE])
    })
})

describe('the share sheet', () => {
    test('shows one file at a time', async () => {
        const { opened, open } = holdSheets()
        const source = await stored(new Uint8Array([1]))
        const both = Promise.all([downloadFile(source), downloadFile(source)])
        await open(1)
        await vi.waitFor(() => expect(folders()).toHaveLength(2))
        opened[0].close()
        await open(2)
        opened[1].close()
        await both
        expect(opened[0].path).not.toBe(opened[1].path)
        expect(notices).toEqual([])
    })

    test('waits until the user comes back to the app', async () => {
        device.appState = 'background'
        const download = downloadFile(await stored(new Uint8Array([1])))
        await vi.waitFor(() => expect(device.appListeners.size).toBe(1))
        expect(shared).toEqual([])
        device.appState = 'active'
        for (const listener of device.appListeners) listener('active')
        await download
        expect(shared).toHaveLength(1)
        expect(device.appListeners.size).toBe(0)
    })

    test.each([
        ['downloadFile', async () => downloadFile(await stored(new Uint8Array([1])))],
        ['saveFile', () => saveFile({ bytes: new Uint8Array([1]), fileName: 'a', mimeType: '' })],
    ])('of %s stops to wait at the end of the session, with no message', async (_name, start) => {
        device.appState = 'background'
        const work = start()
        await vi.waitFor(() => expect(device.appListeners.size).toBe(1))
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await work
        expect(device.appListeners.size).toBe(0)
        expect([shared, notices, folders()]).toEqual([[], [], []])
    })

    test('opens after a dialog that still closes', async () => {
        const { sheet } = device
        let tries = 0
        device.sheet = async uri => {
            tries += 1
            if (tries < 3) throw Object.assign(new Error('no'), { code: 'E_SHARE_PRESENTATION' })
            return sheet(uri)
        }
        await downloadFile(await stored(new Uint8Array([1])))
        expect(shared).toHaveLength(1)
        expect(notices).toEqual([])
    })
})

describe('the files of earlier downloads', () => {
    const save = () =>
        saveFile({ bytes: new Uint8Array([1]), fileName: 'a.pdf', mimeType: 'application/pdf' })

    test('go away an hour after the sheet closed, and never while it is open', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const { opened, open } = holdSheets()
        const first = save()
        await open(1)
        // The second file waits for its sheet, and the clean-up ran before
        vi.setSystemTime(Date.now() + 5 * HOUR_MS)
        const second = save()
        await vi.waitFor(() => expect(folders()).toHaveLength(2))
        expect(existsSync(opened[0].path)).toBe(true)
        opened[0].close()
        await open(2)
        opened[1].close()
        await Promise.all([first, second])

        // Another app can still copy a file when the sheet has closed
        vi.setSystemTime(Date.now() + HOUR_MS - 1000)
        const third = save()
        await open(3)
        opened[2].close()
        await third
        expect(folders()).toHaveLength(3)

        vi.setSystemTime(Date.now() + 2000)
        const fourth = save()
        await open(4)
        opened[3].close()
        await fourth
        expect(folders()).toHaveLength(2)
        expect(existsSync(opened[2].path)).toBe(true)
    })

    test('of an earlier start of the app go too, and nothing else of the cache', async () => {
        const at = (ms: number) => `tinycld-download-${Date.now() - ms}-x`
        const [old, recent] = [at(HOUR_MS + 1000), at(HOUR_MS / 2)]
        for (const name of [old, recent, 'other']) mkdirSync(join(device.cache, name))
        writeFileSync(join(device.cache, 'tinycld-download-1-file'), '')
        await save()
        expect(folders()).not.toContain(old)
        expect(folders()).toEqual(
            expect.arrayContaining([recent, 'other', 'tinycld-download-1-file'])
        )
    })
})

test('saveFile rejects, so that its caller tells the user', async () => {
    device.sheet = async () => {
        throw new Error('no sheet for /cache/a.pdf')
    }
    const saving = saveFile({
        bytes: new Uint8Array([1]),
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
    })
    await expect(saving).rejects.toMatchObject({
        name: 'UserError',
        message: 'The file could not be saved on this device.',
    })
    expect(notices).toEqual([])
    expect(folders()).toEqual([])
})

// The viewer of a PDF reads a file of the device, which stays only while it shows
describe('the PDF that a device shows', () => {
    const PDF = '%PDF-1.4 hello'
    const views = () => {
        const directory = join(device.cache, 'tinycld-view')
        return existsSync(directory) ? readdirSync(directory) : []
    }

    /** Opens as a viewer does. `close` is what its close does. */
    function view(file: string | Blob = otherUrl()) {
        const controller = new AbortController()
        const shown: string[] = []
        const done = showPdfFile(file, controller.signal, uri => shown.push(uri))
        const ended = done.catch((error: unknown) => error)
        const close = async () => {
            controller.abort()
            return ended
        }
        const isShown = () => vi.waitFor(() => expect(shown).toHaveLength(1))
        return { shown, done, ended, close, isShown }
    }

    beforeEach(() => {
        answer = response => response.end(PDF)
    })

    test('is a file of an own directory until the close, and its name says nothing', async () => {
        const pdf = view()
        await pdf.isShown()
        const path = fileURLToPath(pdf.shown[0])
        expect(readFileSync(path, 'utf8')).toBe(PDF)
        expect(path).toMatch(/\/tinycld-view\/[^/]+\.pdf$/)
        expect(path).not.toMatch(/topsecret|sig=/)
        await pdf.close()
        expect(views()).toEqual([])
        expect(logged.join('\n')).not.toMatch(/topsecret|sig=/)
    })

    test('of two viewers have two names, and one close keeps the other', async () => {
        const first = view()
        const second = view()
        await Promise.all([first.isShown(), second.isShown()])
        expect(first.shown[0]).not.toBe(second.shown[0])
        await first.close()
        expect(readFileSync(fileURLToPath(second.shown[0]), 'utf8')).toBe(PDF)
        expect(views()).toHaveLength(1)
        await second.close()
        expect(views()).toEqual([])
    })

    test('that closes during the load shows nothing and leaves no file', async () => {
        let isAsked = false
        answer = response => {
            response.write('%PDF')
            isAsked = true
        }
        const pdf = view()
        await vi.waitFor(() => expect(isAsked).toBe(true))
        await pdf.close()
        expect([pdf.shown, views(), device.openHandles]).toEqual([[], [], 0])
    })

    test('goes at a sign-out', async () => {
        const pdf = view()
        await pdf.isShown()
        const session = currentSession()
        if (session) await signOutOf(session.auth)
        await pdf.ended
        expect(views()).toEqual([])
    })

    test('goes at a change of the user during the load, and shows nothing', async () => {
        let isAsked = false
        answer = response => {
            response.write('%PDF')
            isAsked = true
        }
        const pdf = view()
        await vi.waitFor(() => expect(isAsked).toBe(true))
        await currentSession()?.signIn(MEMBER, PASSWORD)
        await pdf.ended
        expect([pdf.shown, views()]).toEqual([[], []])
    })

    test('of a share link needs no user', async () => {
        const session = currentSession()
        if (session) await signOutOf(session.auth)
        const pdf = view()
        await pdf.isShown()
        expect(readFileSync(fileURLToPath(pdf.shown[0]), 'utf8')).toBe(PDF)
        await pdf.close()
        expect(views()).toEqual([])
    })

    test('that does not load leaves no file', async () => {
        answer = response => {
            response.writeHead(404)
            response.end()
        }
        await expect(view().done).rejects.toThrow()
        expect(views()).toEqual([])
    })

    test('that is too large for Android says so', async () => {
        device.os = 'android'
        vi.stubGlobal('gc', () => {})
        answer = response => {
            response.writeHead(200, { 'Content-Length': 8 * MIB + 1 })
            response.write('abc')
        }
        await expect(view().done).rejects.toBeInstanceOf(TooLargeForDevice)
        expect(views()).toEqual([])
    })

    test('that is a file of the device already is shown as it is, and stays', async () => {
        const path = join(device.cache, 'own.pdf')
        writeFileSync(path, PDF)
        const pdf = view(pathToFileURL(path).href)
        await pdf.isShown()
        expect(pdf.shown).toEqual([pathToFileURL(path).href])
        await pdf.close()
        expect(existsSync(path)).toBe(true)
    })

    test.each([
        ['bytes', new Blob([PDF])],
        ['a data address', 'data:application/pdf;base64,JVBERg=='],
        ['a blob address', 'blob:abc'],
    ])('of %s is not shown, and says it', async (_what, file) => {
        await expect(view(file).done).rejects.toBeInstanceOf(PdfNotOnDevice)
        expect(views()).toEqual([])
    })

    // A viewer can stay on the screen when the session ends: the page of a share link does
    describe('on a screen that stays', () => {
        beforeEach(() => {
            // A DOM for React only. The requests are still those of Node
            const page = new Window()
            vi.stubGlobal('window', page)
            vi.stubGlobal('document', page.document)
            vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
        })

        afterEach(() => {
            cleanup()
        })

        function open(file: string | Blob = otherUrl()) {
            const onUnreadable = vi.fn<(sentence: string, canRetry: boolean) => void>()
            const hook = renderHook(() => usePdfFile(file, { onUnreadable }))
            return { result: hook.result, onUnreadable }
        }

        const stopped = { path: null, sentence: 'Could not show this file.' }

        test('says after a sign-out that it did not load, and can be tried again', async () => {
            const { result, onUnreadable } = open()
            await vi.waitFor(() => expect(result.current.path).not.toBeNull())
            const session = currentSession()
            if (session) await signOutOf(session.auth)
            await vi.waitFor(() => expect(result.current).toEqual(stopped))
            expect(onUnreadable.mock.calls).toEqual([[stopped.sentence, true]])
            expect(views()).toEqual([])
        })

        test('says it also after a change of the server in the middle of the load', async () => {
            let isAsked = false
            answer = response => {
                response.write('%PDF')
                isAsked = true
            }
            const { result, onUnreadable } = open()
            await vi.waitFor(() => expect(isAsked).toBe(true))
            setActiveServer(null)
            await vi.waitFor(() => expect(result.current).toEqual(stopped))
            expect(onUnreadable.mock.calls).toEqual([[stopped.sentence, true]])
            await vi.waitFor(() => expect(views()).toEqual([]))
        })

        test('has no second try for bytes', async () => {
            const { onUnreadable } = open(new Blob([PDF]))
            await vi.waitFor(() => expect(onUnreadable).toHaveBeenCalled())
            expect(onUnreadable.mock.calls[0][1]).toBe(false)
        })
    })

    test('that an ended app left goes at the next start, and nothing else', async () => {
        mkdirSync(join(device.cache, 'tinycld-view'))
        writeFileSync(join(device.cache, 'tinycld-view', 'old.pdf'), PDF)
        writeFileSync(join(device.cache, 'other'), '')
        removeViewedFiles()
        expect(folders()).toEqual(['other'])
    })
})
