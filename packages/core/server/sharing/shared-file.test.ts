import type * as ferrobase from 'ferrobase:server'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import type { sharedFileResponse } from '@tinycld/core/server/sharing/shared-file'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'

// `files` works only in a server. The routes are in the server code of core of a copy of the app: see session.test.ts

const ROUTES = `
import { files, routes } from 'ferrobase:server'
import { shareRefusal } from './sharing/refusal'
import { sharedFileResponse } from './sharing/shared-file'

routes.post('/probe/files', async request => {
    const { text, name, type } = await request.json()
    return Response.json(await files.put(text, { name, type }))
}, { public: true })
routes.get('/probe/files/:id', async (request, ctx) => {
    const query = new URL(request.url).searchParams
    const inline = query.get('inline') === 'yes'
    const name = query.get('name') ?? undefined
    try {
        return await sharedFileResponse({ files }, ctx.params.id, { inline, name, request })
    } catch (error) {
        const refusal = shareRefusal(error)
        if (refusal === null) throw error
        return refusal
    }
}, { public: true, stream: true })
`

let app: ScratchApp
let server: TestServer
let directory: string

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-shared-file-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/file-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './file-probe'\n")
    server = await startWithLog(directory, binary =>
        startServer({ app: app.dir, env: 'test', binary })
    )
})

afterAll(async () => {
    try {
        await server?.stop()
    } finally {
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    }
})

async function store(
    type: string,
    { name = 'a.bin', text = 'the bytes', claim = type } = {}
): Promise<string> {
    const response = await fetch(`${server.url}/api/core/probe/files`, {
        method: 'POST',
        body: JSON.stringify({ text, name, type: claim }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const file = await response.json()
    // The server reads the first bytes, so a test must know that it kept the type
    expect(file.type).toBe(type)
    return file.id
}

/**
 * Read the body of each GET to its end. When Node collects an answer that nobody read, it closes the connection. The
 * server then logs a cut body, and the last test finds that line.
 */
const get = (id: string, { inline = true, method = 'GET' } = {}) =>
    fetch(`${server.url}/api/core/probe/files/${id}?inline=${inline ? 'yes' : 'no'}`, { method })

async function kindOf(id: string, inline = true) {
    const response = await get(id, { inline })
    expect(await response.text()).toBe('the bytes')
    return response.headers.get('content-disposition')?.split(';')[0]
}

test('the types fit the server', () => {
    expectTypeOf<Pick<typeof ferrobase, 'files'>>().toExtend<
        Parameters<typeof sharedFileResponse>[0]
    >()
})

test('gives the bytes, with headers that keep the file apart from the app', async () => {
    const response = await get(await store('application/pdf', { name: 'Plan é.pdf' }))
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toMatchObject({
        'content-type': 'application/pdf',
        'content-disposition':
            'inline; filename="Plan _.pdf"; filename*=UTF-8\'\'Plan%20%C3%A9.pdf',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
        'referrer-policy': 'no-referrer',
        'cross-origin-resource-policy': 'same-origin',
    })
    expect(await response.text()).toBe('the bytes')
})

test('gives a file of many chunks in full', async () => {
    const text = '0123456789'.repeat(30_000)
    const response = await get(await store('text/plain', { text }))
    expect((await response.text()) === text).toBe(true)
})

describe('the disposition', () => {
    test.each([
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/gif',
        'image/webp',
        'audio/mpeg',
        'audio/x-wav',
        'video/mp4',
        'video/webm',
    ])('%s is inline, but only when the caller asks for it', async type => {
        const id = await store(type)
        expect(await kindOf(id)).toBe('inline')
        expect(await kindOf(id, false)).toBe('attachment')
    })

    test.each([
        'image/svg+xml',
        'text/html',
        'application/xhtml+xml',
        'text/xml',
        'text/plain',
        'application/octet-stream',
        // Not known here, though the start of the text is that of a known one
        'image/x-new',
        'audio/x-new',
        'video/x-new',
        'application/pdf+xml',
    ])('%s is always an attachment', async type => {
        expect(await kindOf(await store(type))).toBe('attachment')
    })

    test('the case and the parameters of a claimed type change nothing', async () => {
        const image = await store('image/png', { claim: 'IMAGE/PNG; charset=utf-8' })
        expect(await kindOf(image)).toBe('inline')
        const page = await store('text/html', { claim: 'Text/HTML; type=image/png' })
        expect(await kindOf(page)).toBe('attachment')
    })

    test('an SVG with a false claim is an attachment', async () => {
        const text = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        const response = await get(await store('image/svg+xml', { text, name: 'a.png' }))
        expect(response.headers.get('content-disposition')).toMatch(/^attachment;/)
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        expect(await response.text()).toBe(text)
    })

    test('no name can add a header or a parameter, in the engine of the server too', async () => {
        const name = 'a"; filename="b.html\u0085\u202e.txt'
        const response = await get(await store('text/plain', { name }))
        expect(response.headers.get('content-disposition')).toBe(
            'attachment; filename="a__ filename__b.html.txt"; ' +
                "filename*=UTF-8''a%22%3B%20filename%3D%22b.html.txt"
        )
        expect(await response.text()).toBe('the bytes')
    })
})

test('the name of the record goes before the name of the stored file', async () => {
    const id = await store('text/plain', { name: 'old.txt' })
    const path = `${server.url}/api/core/probe/files/${id}`
    const dispositionOf = async (name: string) => {
        const response = await fetch(`${path}?name=${encodeURIComponent(name)}`)
        expect(await response.text()).toBe('the bytes')
        return response.headers.get('content-disposition')
    }
    expect(await dispositionOf('new\r\n"é.txt')).toBe(
        'attachment; filename="new__.txt"; filename*=UTF-8\'\'new%22%C3%A9.txt'
    )
    expect(await dispositionOf('')).toContain('filename="old.txt"')
})

test('HEAD has the headers and no body', async () => {
    const response = await get(await store('image/png'), { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toMatch(/^inline;/)
    // Owed to Ferrobase G142: the answer of a HEAD says a length of 0, and not that of the file. Expect no length, or
    // that of the file, when the pin has the correction
    expect(response.headers.get('content-length')).toBe('0')
    expect(await response.text()).toBe('')
})

test('a file that is not there has the answer of a link that is not there', async () => {
    const response = await get(newId())
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'link_not_found' } })
})

test('no answer to HEAD leaves an error in the log', async () => {
    const id = await store('image/png')
    for (let count = 0; count < 5; count++) await get(id, { method: 'HEAD' })
    await server.stop()
    // The control: this is the log of the server
    expect(linesOf(directory, 'mail is captured')).not.toEqual([])
    // Not each `route_failed`: the stop can meet a call that gave its answer and did not end yet
    expect(linesOf(directory, 'the body was cut')).toEqual([])
})
