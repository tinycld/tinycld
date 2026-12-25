import type * as ferrobase from 'ferrobase:server'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    type checkShareFile,
    SHARE_FILE_MS,
    type SharedFile,
    type ShareFileUse,
    type SignedShareFile,
} from '@tinycld/core/server/sharing/file-ticket'
import type { ShareLink } from '@tinycld/core/server/sharing/link'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'

// `tokens` works only in a server: see session.test.ts. The row of the link and the records are in the request of the
// test, so each request can meet a state that is different from that of the signature.

const ROUTES = `
import { routes, tokens } from 'ferrobase:server'
import { checkShareFile, signShareFiles } from './sharing/file-ticket'
import { shareRefusal } from './sharing/refusal'
import { checkShareSession, openShareSession } from './sharing/session'

const answer = async run => {
    try {
        return Response.json(await run())
    } catch (error) {
        const refusal = shareRefusal(error)
        if (refusal === null) throw error
        return refusal
    }
}
const open = { public: true }
const lookups = ({ link, files }) => {
    const reads = []
    return {
        reads,
        findLink: async key => {
            reads.push(Object.keys(key).join())
            if (link === 'fails') throw new Error('the lookup ran')
            const isIt = link !== null && ('id' in key ? link.id === key.id : link.token === key.token)
            // A function cannot be in the request of the test
            return isIt ? { ...link, ownerCanHold: async () => true } : null
        },
        findFile: async (link, record) => {
            reads.push('file')
            return files[link.target + '/' + record] ?? null
        },
    }
}

routes.post('/probe/sign', async request => {
    const body = await request.json()
    const { scope, link, records, use } = body
    return answer(() => signShareFiles({ tokens }, scope, link, { records, use }, lookups(body).findFile))
}, open)
routes.post('/probe/session', async request => {
    const { scope, link } = await request.json()
    return answer(() => openShareSession({ tokens }, scope, link))
}, open)
routes.post('/probe/check-session', async request => {
    const body = await request.json()
    return answer(() => checkShareSession({ tokens }, body.scope, body.text, lookups(body).findLink))
}, open)
routes.post('/probe/raw', async request => Response.json(await tokens.sign(await request.json())), open)

// The state of the test is in a header, because the ticket works only with GET and HEAD
const read = async request => {
    const state = JSON.parse(request.headers.get('X-State'))
    const { reads, findLink, findFile } = lookups(state)
    return answer(async () => {
        const checked = await checkShareFile({ tokens }, state.scope, request, findLink, findFile, state.now)
        return { ...checked, reads }
    })
}
routes.get('/probe/file', read, open)
routes.post('/probe/file', read, open)
`

const token = `${'aB3'.repeat(21)}z`
/** A link as a request of the test can hold it. */
type SentLink = Omit<ShareLink, 'ownerCanHold'>

const link: SentLink = {
    id: 'link-1',
    token,
    role: 'editor',
    isActive: true,
    expiresAt: null,
    target: 'folder-1',
}
const files: Record<string, SharedFile> = {
    'folder-1/photo-1': { id: 'file-1', name: 'Sunset.png' },
    'folder-1/photo-2': { id: 'file-2' },
    'folder-2/photo-1': { id: 'file-1' },
}
const INVALID = [401, 'invalid_token']
const NOT_FOUND = [404, 'link_not_found']

let app: ScratchApp
let server: TestServer
let directory: string

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-share-file-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/ticket-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './ticket-probe'\n")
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

const post = (path: string, body: unknown) =>
    fetch(`${server.url}/api/core/probe/${path}`, { method: 'POST', body: JSON.stringify(body) })

const signMany = (records: string[], use: ShareFileUse = 'view') =>
    post('sign', { scope: 'widgets', link, files, records, use })

async function sign(record = 'photo-1', use: ShareFileUse = 'view'): Promise<SignedShareFile> {
    const response = await signMany([record], use)
    expect(response.status, await response.clone().text()).toBe(200)
    const [signed] = await response.json()
    return signed
}

interface State {
    scope?: string
    link?: SentLink | null | 'fails'
    files?: Record<string, SharedFile>
    now?: number
}

const read = (fileToken: string, state: State = {}, init: RequestInit = {}) =>
    fetch(`${server.url}/api/core/probe/file?fileToken=${encodeURIComponent(fileToken)}`, {
        ...init,
        headers: { 'X-State': JSON.stringify({ scope: 'widgets', link, files, ...state }) },
    })

async function codeOf(response: Response) {
    const { error } = await response.json()
    return [response.status, error?.code]
}

test('the types fit the server', () => {
    expectTypeOf<Pick<typeof ferrobase, 'tokens'>>().toExtend<
        Parameters<typeof checkShareFile>[0]
    >()
})

describe('a good ticket', () => {
    test('gives the file of now, with one read of the link', async () => {
        const { fileToken } = await sign()
        const response = await read(fileToken)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            link,
            record: 'photo-1',
            file: { id: 'file-1', name: 'Sunset.png' },
            use: 'view',
            reads: ['id', 'file'],
        })
    })

    test('keeps its use', async () => {
        const { fileToken } = await sign('photo-1', 'download')
        expect(await (await read(fileToken)).json()).toMatchObject({ use: 'download' })
    })

    test('works for HEAD', async () => {
        const { fileToken } = await sign()
        expect((await read(fileToken, {}, { method: 'HEAD' })).status).toBe(200)
    })

    test('says when it ends', async () => {
        const before = Date.now()
        const { endsAt } = await sign()
        // The clock of the server can be some seconds away
        expect(Math.abs(endsAt - before - SHARE_FILE_MS)).toBeLessThan(30_000)
    })

    // Its holder can read it
    test('holds ids and a digest, and no token of the link, role, visitor or name', async () => {
        const { fileToken } = await sign()
        const [, payload = ''] = fileToken.split('.')
        const text = Buffer.from(payload, 'base64url').toString()
        expect(JSON.parse(text)).toEqual({
            p: 'share-file:widgets',
            s: 'link-1',
            d: {
                target: 'folder-1',
                record: 'photo-1',
                file: 'file-1',
                use: 'view',
                digest: createHash('sha256').update(token).digest('hex'),
            },
            e: expect.any(Number),
        })
        expect(text).not.toContain(token)
    })
})

describe('the signature of many files', () => {
    test('gives null for a record that is not in the link, and keeps the order', async () => {
        const answer = await (await signMany(['photo-2', 'other', 'photo-1'])).json()
        expect(answer).toEqual([
            { record: 'photo-2', fileToken: expect.any(String), endsAt: expect.any(Number) },
            null,
            { record: 'photo-1', fileToken: expect.any(String), endsAt: expect.any(Number) },
        ])
    })

    test('takes 100 files, and no more', async () => {
        const records = Array.from({ length: 101 }, () => 'photo-1')
        expect((await signMany(records.slice(1))).status).toBe(200)
        expect((await signMany(records)).status).toBe(500)
    })
})

describe('a link that is not good any more', () => {
    test.each([
        ['has no row', null, NOT_FOUND],
        ['is revoked', { ...link, isActive: false }, [410, 'link_gone']],
        ['ended', { ...link, expiresAt: 1 }, [410, 'link_gone']],
        ['has a new token in the same row', { ...link, token: 'n'.repeat(64) }, NOT_FOUND],
        ['is another link', { ...link, id: 'link-2' }, NOT_FOUND],
        ['has another target', { ...link, target: 'folder-2' }, INVALID],
    ])('refuses a ticket whose link %s', async (_case, now, expected) => {
        const { fileToken } = await sign()
        expect(await codeOf(await read(fileToken, { link: now }))).toEqual(expected)
    })

    test('a lower role still reads the file: each role can read', async () => {
        const { fileToken } = await sign()
        expect((await read(fileToken, { link: { ...link, role: 'viewer' } })).status).toBe(200)
    })
})

describe('a file that is not good any more', () => {
    test.each([
        ['is not in the link', {}],
        ['has another file', { 'folder-1/photo-1': { id: 'file-9' } }],
    ])('refuses a ticket whose record %s', async (_case, now) => {
        const { fileToken } = await sign()
        expect(await codeOf(await read(fileToken, { files: now }))).toEqual(NOT_FOUND)
    })
})

describe('a text that is no ticket of this scope', () => {
    // 'fails' proves that no lookup runs for it
    const refused = async (text: string, state: State = {}) =>
        expect(await codeOf(await read(text, { link: 'fails', ...state }))).toEqual(INVALID)

    test('another scope', async () => {
        const { fileToken } = await sign()
        await refused(fileToken, { scope: 'gadgets' })
    })

    test('a session as a ticket, and a ticket as a session', async () => {
        const session = await (await post('session', { scope: 'widgets', link })).json()
        await refused(session.sessionToken)
        const { fileToken } = await sign()
        const body = { scope: 'widgets', link: 'fails', files, text: fileToken }
        expect(await codeOf(await post('check-session', body))).toEqual(INVALID)
    })

    test('a changed character in each part', async () => {
        const { fileToken } = await sign()
        const parts = fileToken.split('.')
        expect(parts).toHaveLength(3)
        for (const [index, part] of parts.entries()) {
            const changed = `${part[0] === 'A' ? 'B' : 'A'}${part.slice(1)}`
            await refused(parts.with(index, changed).join('.'))
        }
    })

    test('the data of one ticket with the signature of another', async () => {
        const [head, payload] = (await sign('photo-1')).fileToken.split('.')
        const mac = (await sign('photo-2')).fileToken.split('.')[2]
        await refused([head, payload, mac].join('.'))
    })

    test.each(['', 'x', token, 'fb1.e30.x'])('the text %j', async text => {
        await refused(text)
    })

    const data = {
        target: 'folder-1',
        record: 'photo-1',
        file: 'file-1',
        use: 'view',
        digest: createHash('sha256').update(token).digest('hex'),
    }

    test.each([
        ['no file', { ...data, file: undefined }],
        ['no record', { ...data, record: undefined }],
        ['no target', { ...data, target: undefined }],
        ['no digest', { ...data, digest: undefined }],
        ['another use', { ...data, use: 'edit' }],
    ])('a signed text with %s', async (_case, wrong) => {
        const body = { purpose: 'share-file:widgets', subject: 'link-1', ttl: 60_000 }
        await refused(await (await post('raw', { ...body, data: wrong })).json())
        // The control: the same text with good data is a ticket
        const good = await (await post('raw', { ...body, data })).json()
        expect((await read(good)).status).toBe(200)
    })
})

test('a ticket works only for GET and HEAD, and only in the URL', async () => {
    const { fileToken } = await sign()
    const posted = await read(fileToken, { link: 'fails' }, { method: 'POST' })
    expect(await codeOf(posted)).toEqual(INVALID)
    const state = JSON.stringify({ scope: 'widgets', link: 'fails', files })
    const inHeader = await fetch(`${server.url}/api/core/probe/file`, {
        headers: { 'X-State': state, 'X-Share-Token': fileToken },
    })
    expect(await codeOf(inHeader)).toEqual(INVALID)
})

// The last two tests: one moves the clock, and one reads the log of all tests
test('a ticket ends after 10 minutes, with the answer of a wrong one', async () => {
    expect(SHARE_FILE_MS).toBe(600_000)
    const { fileToken } = await sign()
    await server.clock.advance(8 * 60_000)
    expect((await read(fileToken)).status).toBe(200)
    await server.clock.advance(2 * 60_000)
    const ended = await read(fileToken, { link: 'fails' })
    const wrong = await read('x', { link: 'fails' })
    expect(ended.status).toBe(401)
    expect(await ended.text()).toBe(await wrong.text())
})

test('no ticket is in the log', async () => {
    const { fileToken } = await sign()
    expect((await read(fileToken, { link: 'fails' })).status).toBe(500)
    await server.stop()
    const log = logOf(directory)
    // The control: the log has the error of the route
    expect(log).toContain('the lookup ran')
    expect(log).not.toContain(fileToken)
    expect(log).not.toContain('fileToken')
    expect(log).not.toContain(token)
})
