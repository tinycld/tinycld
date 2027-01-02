import {
    appendFileSync,
    closeSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readdirSync,
    readFileSync,
    readSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { withPreviewFile } from '@tinycld/core/client/file-viewer/with-preview-file'
import { currentDb } from '@tinycld/core/client/lib/data'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'
const MIB = 1024 * 1024

// Node cannot load the native modules. The files are real ones on the disk of the test.
const device = vi.hoisted(() => ({ cache: '', keys: new Map<string, string>() }))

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
        get size() {
            return statSync(this.path).size
        }
        create() {
            writeFileSync(this.path, '', { flag: 'wx' })
        }
        open() {
            const { path } = this
            const file = openSync(path, 'r')
            return {
                writeBytes: async (bytes: Uint8Array) => appendFileSync(path, bytes),
                readBytes: async (length: number) => {
                    const bytes = new Uint8Array(length)
                    return bytes.slice(0, readSync(file, bytes))
                },
                close: () => closeSync(file),
            }
        }
    }
    class Directory extends Entry {
        create() {
            mkdirSync(this.path)
        }
        list() {
            return readdirSync(this.path).map(name => new Directory(this, name))
        }
    }
    const Paths = {
        get cache() {
            return new Directory(pathToFileURL(device.cache).href)
        },
    }
    const FileSystem = { File, Directory, Paths, FileMode: { ReadOnly: 'r', WriteOnly: 'w' } }
    return { One: { Storage: localStorage, FileSystem } }
})
vi.mock('react-native', () => ({
    Platform: { OS: 'ios' },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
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
    device.cache = mkdtempSync(join(tmpdir(), 'tinycld-cache-'))
    setActiveServer(fileServer.server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    rmSync(device.cache, { recursive: true, force: true })
})

const folders = () => readdirSync(device.cache)

function files() {
    const db = currentDb()
    if (db === null) throw new Error('Nobody is signed in')
    return filesOf(db)
}

async function stored(
    bytes: Uint8Array<ArrayBuffer>,
    displayName: string
): Promise<FilePreviewSource> {
    const { id, type, size } = await files().uploadFile(new File([bytes], 'a.bin'))
    return { fileId: id, displayName, mimeType: type, size }
}

const pathOf = (file: UploadFile) => {
    if (!('uri' in file)) throw new Error('On native the file is on the disk')
    return fileURLToPath(file.uri)
}

const ADDRESS = 'https://widgets.test/f?sig=topsecret'
const shared = { fileId: 'x', displayName: 'a.txt', mimeType: 'text/plain', size: 3, url: ADDRESS }

const errorOf = (work: Promise<unknown>) =>
    work.then(
        () => {
            throw new Error('It did not fail')
        },
        (error: Error) => error
    )

test('gives a file on the disk that an upload reads, and deletes it after that', async () => {
    const bytes = new Uint8Array(9 * MIB).map((_, index) => index % 251)
    const source = await stored(bytes, '../a/Über 100%?.bin')
    const seen = await withPreviewFile(source, {}, async (file, signal) => {
        const path = pathOf(file)
        const onDisk = readFileSync(path).equals(bytes)
        const copy = await files().uploadFile(file, { signal })
        return { path, onDisk, name: file.name, type: file.type, size: file.size, copy }
    })
    expect(seen).toMatchObject({
        onDisk: true,
        name: '../a/Über 100%?.bin',
        type: source.mimeType,
        size: bytes.length,
        copy: { size: bytes.length },
    })
    // The name of a user is never a path: the file is in one directory of the cache
    expect(basename(join(seen.path, '../..'))).toBe(basename(device.cache))
    expect(basename(seen.path)).toBe('.._a_Über 100%?.bin')
    expect(folders()).toEqual([])
})

test('deletes the file after a failed upload, and gives its error', async () => {
    const refused = new Error('no')
    vi.stubGlobal('fetch', async () => new Response('abc'))
    const work = withPreviewFile(shared, {}, async () => {
        expect(folders()).toHaveLength(1)
        throw refused
    })
    expect(await errorOf(work)).toBe(refused)
    expect(folders()).toEqual([])
})

test('deletes the part of a file after a failed download', async () => {
    const headers = { 'Content-Length': '100' }
    vi.stubGlobal('fetch', async () => new Response('abc', { headers }))
    const use = vi.fn()
    const error = await errorOf(withPreviewFile(shared, {}, use))
    expect(error).toBeInstanceOf(ServerUnreachableError)
    expect(use).not.toHaveBeenCalled()
    expect(folders()).toEqual([])
})

test('asks for the address again for each part', async () => {
    const source = await stored(new Uint8Array(20 * MIB), 'a.bin')
    const requests = vi.spyOn(globalThis, 'fetch')
    await withPreviewFile(source, {}, async () => {})
    const paths = requests.mock.calls.map(([input]) => new URL(String(input)).pathname)
    const part = ['/api/files/sign', `/api/files/${source.fileId}`]
    expect(paths).toEqual([...part, ...part, ...part])
})

test('deletes the file after an abort in the download, and does not use it', async () => {
    const controller = new AbortController()
    // As the real one: only its signal stops a request
    vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
        controller.abort()
        signal?.throwIfAborted()
        return new Response('abc')
    })
    const use = vi.fn()
    const work = withPreviewFile(shared, { signal: controller.signal }, use)
    expect(await errorOf(work)).toBe(controller.signal.reason)
    expect(use).not.toHaveBeenCalled()
    expect(folders()).toEqual([])
})

test('deletes the file after an abort in the upload, with the error of uploadFile', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', async () => new Response('abc'))
    const work = withPreviewFile(shared, { signal: controller.signal }, async file => {
        controller.abort()
        await files().uploadFile(file, { signal: controller.signal })
    })
    expect(await errorOf(work)).toBe(controller.signal.reason)
    expect(folders()).toEqual([])
})

test('deletes the file at the end of the session', async () => {
    vi.stubGlobal('fetch', async () => new Response('abc'))
    const session = currentSession()
    const work = withPreviewFile(shared, {}, async () => {
        expect(folders()).toHaveLength(1)
        if (session) await signOutOf(session.auth)
    })
    expect(await errorOf(work)).toMatchObject({ code: 'other_user' })
    expect(folders()).toEqual([])
})
