import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { log } from '@tinycld/core/client/lib/logger'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openDraftDevice, removeLostTexts } from './draft-device'
import { createDraftStorage, type DeviceDraft, MAX_DRAFT_LENGTH } from './draft-storage'

// Node cannot load the native modules. The files are real ones on the disk of the test, and `index` is `One.Storage`.
const device = vi.hoisted(() => ({
    support: '',
    index: new Map<string, string>(),
    /** What a write leaves on the disk before it fails. Null: a write works. */
    halfWrite: null as string | null,
    failIndex: false,
    failDelete: false,
}))

vi.mock('one', () => {
    class Entry {
        readonly uri: string
        constructor(...parts: (string | Entry)[]) {
            this.uri = parts.map(part => (typeof part === 'string' ? part : part.uri)).join('/')
        }
        get path() {
            return fileURLToPath(this.uri)
        }
        get name() {
            return basename(this.path)
        }
        get exists() {
            return existsSync(this.path)
        }
        delete() {
            if (device.failDelete) throw new Error(`No access to ${this.path}`)
            rmSync(this.path, { recursive: true })
        }
    }
    class File extends Entry {
        writeSync(text: string) {
            writeFileSync(this.path, device.halfWrite ?? text)
            if (device.halfWrite !== null) throw new Error(`No space for ${this.path}`)
        }
        textSync() {
            return readFileSync(this.path, 'utf8')
        }
    }
    class Directory extends Entry {
        create({ intermediates = false, idempotent = false } = {}) {
            if (idempotent && this.exists) return
            mkdirSync(this.path, { recursive: intermediates })
        }
        list() {
            return readdirSync(this.path).map(name => new File(this, name))
        }
    }
    const getDirectories = () => ({ applicationSupport: pathToFileURL(device.support).href })
    const Storage = {
        getAllKeys: () => [...device.index.keys()],
        getItem: (key: string) => device.index.get(key) ?? null,
        setItem: (key: string, value: string) => {
            if (device.failIndex) throw new Error('No space')
            device.index.set(key, value)
        },
        removeItem: (key: string) => void device.index.delete(key),
    }
    return { One: { Storage, FileSystem: { File, Directory, getDirectories } } }
})

const ada = { url: 'https://one.example', userId: 'ada' }
const bob = { url: 'https://one.example', userId: 'bob' }

const draft = (surfaceId: string, more: Partial<DeviceDraft> = {}): DeviceDraft => ({
    kind: 'text',
    surfaceId,
    id: `id of ${surfaceId}`,
    html: '<p>secret</p>',
    text: 'secret',
    began: { value: 'secret of before', written: null },
    at: Date.now(),
    isOlder: false,
    ...more,
})

let onFailure = vi.fn()

/** A start of the app. */
function start() {
    removeLostTexts()
    const drafts = createDraftStorage(openDraftDevice, onFailure)
    drafts.clean()
    return drafts
}

const folder = () => join(device.support, 'tinycld-drafts')
const files = () => (existsSync(folder()) ? readdirSync(folder()) : [])
const onDisk = () => files().map(name => readFileSync(join(folder(), name), 'utf8'))
const textsOf = (drafts: ReturnType<typeof start>) =>
    drafts.list(ada).map(({ surfaceId, text, isOlder }) => [surfaceId, text, isOlder])

beforeEach(() => {
    device.support = mkdtempSync(join(tmpdir(), 'tinycld-support-'))
    device.index.clear()
    device.halfWrite = null
    device.failIndex = false
    device.failDelete = false
    onFailure = vi.fn()
})
afterEach(() => {
    vi.restoreAllMocks()
    rmSync(device.support, { recursive: true, force: true })
})

test('a text is in a file of its own, and the index shows nothing of it', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    const [one, two] = [draft('a'), draft('b ü/..', { kind: 'reply' })]
    expect([drafts.write(ada, one), drafts.write(ada, two)]).toEqual([true, true])
    expect(onDisk().filter(text => text.includes('secret'))).toHaveLength(2)
    expect(JSON.stringify([...device.index])).not.toContain('secret')
    expect(files().join()).not.toMatch(/ada|secret|example/)
    expect(start().list(ada)).toEqual([one, two])
})

test('a new text takes the place of the file of before', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    const before = files().length
    drafts.write(ada, draft('a', { text: 'newer', html: 'newer' }))
    expect(files()).toHaveLength(before)
    expect(textsOf(drafts)).toEqual([['a', 'newer', false]])
    drafts.remove(ada, draft('a'))
    expect(onDisk().join()).not.toContain('newer')
})

test.each([
    ['a sign-out', null],
    ['another user', bob.userId],
])('%s leaves no text on the disk, also after a late write', (_name, next) => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    drafts.write(ada, draft('b'))
    drafts.setUser(ada.url, next)
    expect(drafts.write(ada, draft('a'))).toBe(false)
    expect(onDisk().join()).not.toMatch(/secret|ada/)
    expect(JSON.stringify([...device.index])).not.toContain('ada')
    expect(files()).toHaveLength(next === null ? 0 : 1)
})

test('a write that stops halfway keeps the last good text, and leaves no part of the new one', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    const before = files()
    device.halfWrite = '{"form'
    expect(drafts.write(ada, draft('a', { text: 'newer' }))).toBe(false)
    expect(files()).toEqual(before)
    device.halfWrite = null
    expect(textsOf(start())).toEqual([['a', 'secret', false]])
    expect(onFailure).toHaveBeenCalledTimes(1)
})

test('an index that takes no entry keeps the last good text, and leaves no file', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    const before = files()
    device.failIndex = true
    expect(drafts.write(ada, draft('a', { text: 'newer' }))).toBe(false)
    expect(drafts.write(ada, draft('b'))).toBe(false)
    expect(files()).toEqual(before)
    expect(textsOf(drafts)).toEqual([['a', 'secret', false]])
})

test('a text that is too long marks the copy of before', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    expect(drafts.write(ada, draft('a', { html: 'x'.repeat(MAX_DRAFT_LENGTH + 1) }))).toBe(false)
    expect(textsOf(start())).toEqual([['a', 'secret', true]])
})

test('the start removes a file with no entry: the app stopped between the two', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    const kept = files()
    writeFileSync(join(folder(), 'lost.json'), 'secret')
    // The temporary file of a write that the system did not end
    writeFileSync(join(folder(), '.part'), 'secr')
    const again = start()
    expect(files()).toEqual(kept)
    expect(textsOf(again)).toEqual([['a', 'secret', false]])
})

test('an entry with no file gives no draft, and the start removes it', () => {
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    for (const name of files()) {
        const path = join(folder(), name)
        if (readFileSync(path, 'utf8').includes('secret')) rmSync(path)
    }
    expect(drafts.list(ada)).toEqual([])
    start()
    expect([...device.index.keys()].filter(key => key.endsWith(' a'))).toEqual([])
    expect(onFailure).not.toHaveBeenCalled()
})

test('a delete that fails gives no draft back, and the next start tries it again', () => {
    const warned = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const drafts = start()
    drafts.setUser(ada.url, ada.userId)
    drafts.write(ada, draft('a'))
    drafts.write(ada, draft('b'))
    device.failDelete = true
    drafts.setUser(ada.url, null)
    expect(device.index.size).toBe(0)
    expect(onDisk().join()).toContain('secret')
    expect(warned).toHaveBeenCalled()
    // The message of the device has the path, and the text must be in no log
    expect(JSON.stringify(warned.mock.calls)).not.toMatch(/secret|tinycld-drafts/)

    start()
    expect(onDisk().join()).toContain('secret')
    device.failDelete = false
    start()
    expect(files()).toEqual([])
})

test('an entry of the old form, with the text in it, goes away at the start', () => {
    device.index.set(`tinycld_draft ${ada.url} ada text - a`, JSON.stringify({ html: 'secret' }))
    device.index.set('of another part', 'secret')
    start()
    expect([...device.index]).toEqual([['of another part', 'secret']])
})
