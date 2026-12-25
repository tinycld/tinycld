import type * as ferrobase from 'ferrobase:server'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import type { ShareLink } from '@tinycld/core/server/sharing/link'
import {
    type openShareSession,
    SHARE_SESSION_MS,
    type ShareSessionAnswer,
    shareTokenOf,
} from '@tinycld/core/server/sharing/session'
import type { ShareMountSession } from '@tinycld/core/shared/lib/editor/share-mount'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'

// `tokens` works only in a server. The routes are in the server code of core of a copy of the app. The scope is an argument, so one package can stand for two.

const ROUTES = `
import { routes, tokens } from 'ferrobase:server'
import { resolveShareLink } from './sharing/link'
import { shareRefusal } from './sharing/refusal'
import { checkShareSession, openShareSession } from './sharing/session'

const post = (path, run) =>
    routes.post(path, async request => {
        try {
            return Response.json(await run(await request.json()))
        } catch (error) {
            const refusal = shareRefusal(error)
            if (refusal === null) throw error
            return refusal
        }
    }, { public: true })

// 'fails' stands for a lookup that must not run, or that has a defect
const findIn = link => async key => {
    if (link === 'fails') throw new Error('the lookup ran')
    const isIt = link !== null && ('id' in key ? link.id === key.id : link.token === key.token)
    // A function cannot be in the request of the test
    return isIt ? { ...link, ownerCanHold: async () => true } : null
}

post('/probe/open', ({ scope, link, visitorId }) => openShareSession({ tokens }, scope, link, visitorId))
post('/probe/check', ({ scope, sessionToken, link, now }) =>
    checkShareSession({ tokens }, scope, sessionToken, findIn(link), now)
)
post('/probe/resolve', ({ token, link }) => resolveShareLink(token, findIn(link)))
post('/probe/sign', async options => ({ sessionToken: await tokens.sign(options) }))
`

const HOUR = 3_600_000
const token = `${'aB3'.repeat(21)}z`
/** A link as a request of the test can hold it. */
type SentLink = Omit<ShareLink, 'ownerCanHold'>

const editorLink: SentLink = {
    id: 'link-1',
    token,
    role: 'editor',
    isActive: true,
    expiresAt: null,
    target: 'record-1',
}
const visitorId = 'anon_0123456789ABCDEFGHijkl'

let app: ScratchApp
let server: TestServer
let directory: string

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-sharing-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/share-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './share-probe'\n")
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

async function open(change: Partial<SentLink> = {}, id: string | undefined = visitorId) {
    const link = { ...editorLink, ...change }
    const response = await post('open', { scope: 'widgets', link, visitorId: id })
    expect(response.status, await response.clone().text()).toBe(200)
    const answer: ShareSessionAnswer = await response.json()
    return answer
}

interface Check {
    scope?: string
    sessionToken: string
    link?: SentLink | null | 'fails'
    now?: number
}
const check = ({ scope = 'widgets', link = editorLink, ...rest }: Check) =>
    post('check', { scope, link, ...rest })

async function codeOf(response: Response) {
    const { error } = await response.json()
    return [response.status, error.code]
}
const INVALID = [401, 'invalid_token']

const sign = async (options: { purpose: string; data: unknown; subject?: string }) => {
    const response = await post('sign', { subject: editorLink.id, ttl: HOUR, ...options })
    expect(response.status, await response.clone().text()).toBe(200)
    const { sessionToken } = await response.json()
    return String(sessionToken)
}

test('the types fit the server and the client', () => {
    expectTypeOf<Pick<typeof ferrobase, 'tokens'>>().toExtend<
        Parameters<typeof openShareSession>[0]
    >()
    // The package adds the name and the type of its record
    expectTypeOf<ShareSessionAnswer>().toEqualTypeOf<Omit<ShareMountSession, 'name' | 'mimeType'>>()
    expectTypeOf<
        ShareSessionAnswer & { name: string; mimeType: string }
    >().toExtend<ShareMountSession>()
})

describe('`openShareSession`', () => {
    test('keeps the visitor, and gives the name, the role and the target', async () => {
        const { sessionToken, ...rest } = await open()
        expect(sessionToken).not.toBe('')
        expect(rest).toEqual({
            visitorId,
            // From the calculation of the old server: see visitor.test.ts
            displayName: 'Anon Clever Quokka',
            role: 'editor',
            target: 'record-1',
        })
    })

    test.each([undefined, '', 'anon_!!!', 'anon_short'])('makes a new visitor for %j', async id => {
        const link = editorLink
        const response = await post('open', { scope: 'widgets', link, visitorId: id })
        const answer = await response.json()
        expect(answer.visitorId).toMatch(/^anon_[A-Za-z0-9]{22}$/)
        expect(answer.displayName).toMatch(/^Anon [A-Z][a-z]+ [A-Z][a-z]+$/)
    })
})

describe('`checkShareSession`', () => {
    test('gives the link of now, the visitor and the role of the session', async () => {
        const { sessionToken } = await open({ role: 'commentor' })
        const response = await check({ sessionToken })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            link: editorLink,
            visitorId,
            displayName: 'Anon Clever Quokka',
            role: 'commentor',
        })
    })

    test.each([
        ['is revoked', { isActive: false }, [410, 'link_gone']],
        ['ended', { expiresAt: 1 }, [410, 'link_gone']],
        ['has another target', { target: 'other' }, INVALID],
        ['permits less', { role: 'viewer' }, INVALID],
        ['has an unknown role', { role: 'owner' as 'editor' }, INVALID],
    ] satisfies [
        string,
        Partial<SentLink>,
        unknown[],
    ][])('refuses an open session when its link %s', async (_case, change, expected) => {
        const { sessionToken } = await open()
        expect((await check({ sessionToken })).status).toBe(200)
        const link = { ...editorLink, ...change }
        expect(await codeOf(await check({ sessionToken, link }))).toEqual(expected)
    })

    test.each([
        ['is not there', null],
        ['has a new token in the same row', { ...editorLink, token: 'n'.repeat(64) }],
        ['has the same token in another row', { ...editorLink, id: 'link-2' }],
    ])('refuses a session whose link %s', async (_case, link) => {
        const { sessionToken } = await open()
        const response = await check({ sessionToken, link })
        expect(await codeOf(response)).toEqual([404, 'link_not_found'])
    })

    // The holder of a session can read it. With the token, a session that got out would give the link for its whole life
    test('a session does not hold the token of its link', async () => {
        const { sessionToken } = await open()
        const [, payload = ''] = sessionToken.split('.')
        const text = Buffer.from(payload, 'base64url').toString()
        const digest = createHash('sha256').update(token).digest('hex')
        expect(JSON.parse(text)).toEqual({
            p: 'share-session:widgets',
            s: 'link-1',
            d: { visitorId, role: 'editor', target: 'record-1', digest },
            e: expect.any(Number),
        })
        expect(text).not.toContain(token)
    })

    test('the digest in a session opens no link', async () => {
        const digest = createHash('sha256').update(token).digest('hex')
        const response = await post('resolve', { token: digest, link: editorLink })
        expect(await codeOf(response)).toEqual([404, 'link_not_found'])
    })

    test('compares the end of the link with `now`', async () => {
        const at = Date.UTC(2099, 0, 1)
        const { sessionToken } = await open()
        const link = { ...editorLink, expiresAt: at }
        expect((await check({ sessionToken, link, now: at - 1 })).status).toBe(200)
        expect((await check({ sessionToken, link, now: at })).status).toBe(410)
    })

    test('refuses a session of another scope', async () => {
        const { sessionToken } = await open()
        const response = await check({ sessionToken, scope: 'gadgets', link: 'fails' })
        expect(await codeOf(response)).toEqual(INVALID)
    })

    const digest = createHash('sha256').update(token).digest('hex')
    const claims = { visitorId, role: 'editor', target: 'record-1', digest }

    test('refuses a token of another purpose of the same package', async () => {
        const signed = await sign({ purpose: 'share-session:widgets', data: claims })
        // The control: only the purpose is different
        expect((await check({ sessionToken: signed })).status).toBe(200)
        for (const purpose of ['share-session', 'widgets', 'download:widgets']) {
            const sessionToken = await sign({ purpose, data: claims })
            expect(await codeOf(await check({ sessionToken, link: 'fails' }))).toEqual(INVALID)
        }
    })

    test.each([
        ['nothing', null],
        ['an unknown role', { ...claims, role: 'owner' }],
        ['no target', { ...claims, target: undefined }],
        ['no digest', { ...claims, digest: undefined }],
        ['a digest of another form', { ...claims, digest: token }],
        ['a visitor of another form', { ...claims, visitorId: 'root' }],
    ])('refuses a token that holds %s', async (_case, data) => {
        const sessionToken = await sign({ purpose: 'share-session:widgets', data })
        expect(await codeOf(await check({ sessionToken, link: 'fails' }))).toEqual(INVALID)
    })

    test('refuses a changed token and other texts, before it looks for a link', async () => {
        const { sessionToken } = await open()
        const last = sessionToken.at(-5) === 'A' ? 'B' : 'A'
        const changed = `${sessionToken.slice(0, -5)}${last}${sessionToken.slice(-4)}`
        for (const text of [changed, '', 'x', token, 'x'.repeat(10_000), 'a\ud800']) {
            const response = await check({ sessionToken: text, link: 'fails' })
            expect(await codeOf(response), text.slice(0, 20)).toEqual(INVALID)
        }
    })

    test('each cause of `invalid_token` has the same answer', async () => {
        const { sessionToken } = await open()
        const texts = await Promise.all(
            [
                check({ sessionToken: 'x' }),
                check({ sessionToken, scope: 'gadgets' }),
                check({ sessionToken, link: { ...editorLink, target: 'other' } }),
                check({ sessionToken, link: { ...editorLink, role: 'viewer' } }),
            ].map(async response => (await response).text())
        )
        expect(new Set(texts).size).toBe(1)
    })

    test('an error of the lookup is no refusal', async () => {
        const { sessionToken } = await open()
        const response = await check({ sessionToken, link: 'fails' })
        expect(await codeOf(response)).toEqual([500, 'server_error'])
    })
})

test('a token of a link that is not there has the same answer for each text', async () => {
    const texts = await Promise.all(
        ['short', token].map(async text =>
            (await post('resolve', { token: text, link: null })).text()
        )
    )
    expect(texts[0]).toBe(texts[1])
})

test('`shareTokenOf` reads the header', () => {
    const request = (headers: HeadersInit) => new Request('http://127.0.0.1/', { headers })
    expect(shareTokenOf(request({ 'X-Share-Token': 'abc' }))).toBe('abc')
    expect(shareTokenOf(request({ 'X-Share-Token': '' }))).toBeNull()
    expect(shareTokenOf(request({}))).toBeNull()
})

// The last two tests: one moves the clock, and one reads the log of all tests
test('a session ends after 12 hours', async () => {
    expect(SHARE_SESSION_MS).toBe(12 * HOUR)
    const { sessionToken } = await open()
    // The clock of the server also runs by itself, so the test keeps an hour for a slow machine
    await server.clock.advance(11 * HOUR)
    expect((await check({ sessionToken })).status).toBe(200)
    await server.clock.advance(HOUR)
    expect(await codeOf(await check({ sessionToken, link: 'fails' }))).toEqual(INVALID)
})

test('no token is in the log', async () => {
    const { sessionToken } = await open()
    expect((await check({ sessionToken, link: 'fails' })).status).toBe(500)
    await server.stop()
    const log = logOf(directory)
    // The control: the log has the error of the route
    expect(log).toContain('the lookup ran')
    expect(log).not.toContain(token)
    expect(log).not.toContain(sessionToken)
})
