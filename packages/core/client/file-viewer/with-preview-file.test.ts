import { FerrobaseError } from '@ferrobase/client'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { withPreviewFile } from '@tinycld/core/client/file-viewer/with-preview-file'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'

let fileServer: FileServer

beforeAll(async () => {
    fileServer = await startFileServer()
})
afterAll(async () => {
    setActiveServer(null)
    await fileServer?.stop()
})
beforeEach(async () => {
    setActiveServer(fileServer.server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** A stored file of a package `widgets`, as its preview has it. */
async function stored(content: string, displayName = 'order.txt'): Promise<FilePreviewSource> {
    const body = new FormData()
    body.set('file', new File([content], 'stored.txt', { type: 'text/plain' }))
    const response = await currentDb()?.fetch('/api/files', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'stored.txt' },
        body: content,
    })
    const { id } = (await response?.json()) as { id: string }
    return { fileId: id, displayName, mimeType: 'text/plain', size: content.length }
}

const textOf = async (file: UploadFile) => {
    if (!(file instanceof File)) throw new Error('On web the file is a File')
    return { name: file.name, type: file.type, text: await file.text() }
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

test('gives a File with the bytes, the name and the type of the source', async () => {
    const source = await stored('two cogs', '../Über 100%?.txt')
    const result = await withPreviewFile(source, {}, textOf)
    expect(result).toEqual({ name: '../Über 100%?.txt', type: 'text/plain', text: 'two cogs' })
})

test('asks for a new address when the source has `renewUrl`, also with nobody signed in', async () => {
    const session = currentSession()
    if (session) await signOutOf(session.auth)
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
        asked.push(url)
        return new Response('abc')
    })
    const renewUrl = async () => 'https://widgets.test/new'
    await withPreviewFile({ ...shared, renewUrl }, {}, textOf)
    await withPreviewFile(shared, {}, textOf)
    expect(asked).toEqual(['https://widgets.test/new', ADDRESS])
})

test('uses `url` when `renewUrl` gives no address, and fails with no `url`', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
        asked.push(url)
        return new Response('abc')
    })
    const renewUrl = async () => null
    await withPreviewFile({ ...shared, renewUrl }, {}, textOf)
    expect(asked).toEqual([ADDRESS])
    const gone = { ...shared, url: undefined, renewUrl }
    expect((await errorOf(withPreviewFile(gone, {}, textOf))).message).toBe(
        'This file is not available.'
    )
})

test('asks for no address after an abort before the start', async () => {
    const renewUrl = vi.fn(async () => ADDRESS)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const use = vi.fn()
    const signal = AbortSignal.abort()
    const work = withPreviewFile({ ...shared, renewUrl }, { signal }, use)
    expect(await errorOf(work)).toBe(signal.reason)
    for (const call of [renewUrl, fetch, use]) expect(call).not.toHaveBeenCalled()
})

test('rejects at once at an abort while it waits for the address', async () => {
    const controller = new AbortController()
    const renewUrl = () => {
        setTimeout(() => controller.abort())
        return new Promise<never>(() => {})
    }
    const options = { signal: controller.signal }
    const work = withPreviewFile({ ...shared, renewUrl }, options, vi.fn())
    expect(await errorOf(work)).toBe(controller.signal.reason)
})

test('ends with the session, and tells `use` with its signal', async () => {
    vi.stubGlobal('fetch', async () => new Response('abc'))
    const session = currentSession()
    let cut: AbortSignal | undefined
    const work = withPreviewFile(shared, {}, async (_, signal) => {
        cut = signal
        if (session) await signOutOf(session.auth)
    })
    expect(await errorOf(work)).toMatchObject({ code: 'other_user' })
    expect(cut?.aborted).toBe(true)
})

test('asks for a sign-in for a stored file with nobody signed in', async () => {
    const source = await stored('a')
    const session = currentSession()
    if (session) await signOutOf(session.auth)
    const error = await errorOf(withPreviewFile(source, {}, textOf))
    expect(error.message).toBe('Sign in to use this file.')
})

test.each([
    [
        'a file that is not there',
        async () => new Response('', { status: 404 }),
        'This file is not available.',
    ],
    [
        'no answer',
        async () => {
            throw new TypeError(`fetch failed: ${ADDRESS}`)
        },
        'the download got no answer, or was cut',
    ],
] as const)('fails for %s, with no address in the text', async (_case, fetch, text) => {
    vi.stubGlobal('fetch', fetch)
    const use = vi.fn()
    const error = await errorOf(withPreviewFile(shared, {}, use))
    expect(error.message).toBe(text)
    expect(String(error.cause ?? '')).not.toContain('topsecret')
    expect(use).not.toHaveBeenCalled()
})

test('gives the error of the caller as it is', async () => {
    const refused = new FerrobaseError('no_space', 'No space.')
    vi.stubGlobal('fetch', async () => new Response('abc'))
    const work = withPreviewFile(shared, {}, async () => {
        throw refused
    })
    expect(await errorOf(work)).toBe(refused)
})

test.each([
    ['no reason', undefined],
    ['a reason', new Error('closed')],
])('an abort with %s gives the error of an abort of uploadFile', async (_case, reason) => {
    const during = async (abortAt: 'download' | 'use') => {
        const controller = new AbortController()
        vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
            if (abortAt === 'use') return new Response('abc')
            controller.abort(reason)
            signal?.throwIfAborted()
            return new Response('abc')
        })
        const work = withPreviewFile(shared, { signal: controller.signal }, async (_, signal) => {
            controller.abort(reason)
            signal.throwIfAborted()
        })
        expect(await errorOf(work)).toBe(controller.signal.reason)
    }
    await during('download')
    await during('use')
})
