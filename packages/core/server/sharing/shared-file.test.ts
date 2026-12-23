import type * as ferrobase from 'ferrobase:server'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    addPage,
    loggedBinary,
    makeScratchApp,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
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
    const inline = new URL(request.url).searchParams.get('inline') === 'yes'
    try {
        return await sharedFileResponse({ files }, ctx.params.id, { inline, request })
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

const serverLog = () => readFileSync(join(directory, 'server.log'), 'utf8')

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-shared-file-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/file-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './file-probe'\n")
    try {
        const binary = loggedBinary(app, directory)
        server = await startServer({ app: app.dir, env: 'test', binary })
    } catch (error) {
        throw new Error(`the server did not start:\n${serverLog()}`, { cause: error })
    }
})

afterAll(async () => {
    try {
        await server?.stop()
    } finally {
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    }
})

async function store(type: string, { name = 'a.bin', text = 'the bytes' } = {}): Promise<string> {
    const response = await fetch(`${server.url}/api/core/probe/files`, {
        method: 'POST',
        body: JSON.stringify({ text, name, type }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const file = await response.json()
    // The server reads the first bytes, so a test must know that it kept the type
    expect(file.type).toBe(type)
    return file.id
}

const get = (id: string, { inline = true, method = 'GET' } = {}) =>
    fetch(`${server.url}/api/core/probe/files/${id}?inline=${inline ? 'yes' : 'no'}`, { method })

async function kindOf(id: string, inline = true) {
    const response = await get(id, { inline })
    // To its end: the last test reads the log, and a body that is cut leaves an error there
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

    test('an SVG with a false claim is an attachment', async () => {
        const text = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        const response = await get(await store('image/svg+xml', { text, name: 'a.png' }))
        expect(response.headers.get('content-disposition')).toMatch(/^attachment;/)
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    })

    test('no name can add a header or a parameter, in the engine of the server too', async () => {
        const name = 'a"; filename="b.html\u0085\u202e.txt'
        const response = await get(await store('text/plain', { name }))
        expect(response.headers.get('content-disposition')).toBe(
            'attachment; filename="a__ filename__b.html.txt"; ' +
                "filename*=UTF-8''a%22%3B%20filename%3D%22b.html.txt"
        )
    })
})

test('HEAD has the headers and no body', async () => {
    const response = await get(await store('image/png'), { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toMatch(/^inline;/)
    expect(response.headers.get('content-length')).toBeNull()
    expect(await response.text()).toBe('')
})

test('a file that is not there has the answer of a link that is not there', async () => {
    const response = await get(newId())
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'link_not_found' } })
})

test('no answer above left an error in the log', async () => {
    await get(await store('image/png'), { method: 'HEAD' })
    await server.stop()
    const log = serverLog()
    // The control: this is the log of the server
    expect(log).toContain('mail is captured')
    expect(log).not.toContain('route_failed')
})
