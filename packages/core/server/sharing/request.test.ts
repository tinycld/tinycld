import type * as ferrobase from 'ferrobase:server'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import type { resolveShareLink, ShareLink } from '@tinycld/core/server/sharing/link'
import type { answerShareRequest, ShareLimits } from '@tinycld/core/server/sharing/request'
import type { ShareSession } from '@tinycld/core/server/sharing/session'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'

// `kv` and the network of a client are only in a server. The route is in the server code of core in a copy of the app: see
// session.test.ts. A token that starts with "open" has a link.

const ROUTES = `
import { kv, log, routes } from 'ferrobase:server'
import { ShareLinkError } from './internal/sharing/share-link-error'
import { answerShareRequest, answerTicketRequest } from './sharing/request'
import { resolveShareLink } from './sharing/link'
import { shareOwnerCanHold } from './sharing/owner'

// "openunread" is a link whose owner cannot be read: a real read, of a collection that the database does not have
const ownerOf = (token, db) => {
    if (!token.startsWith('openunread')) return async () => true
    const unread = { get: (_users, id) => db.get('core/no_such', id) }
    return () => shareOwnerCanHold({ db: unread, log }, 'user-1', 'probe.share')
}

const findIn = db => async ({ token }) => {
    if (token.startsWith('fails')) throw new Error('the lookup ran')
    if (!token.startsWith('open')) return null
    return { id: 'id of ' + token, token,role: 'viewer', isActive: true, expiresAt: null, target: 'record-1', ownerCanHold: ownerOf(token, db) }
}

routes.post('/probe/request', async (request, ctx) => {
    const { token, limits, isUnknown } = await request.json()
    const client = isUnknown ? null : ctx.client
    const check = async () => ({ link: await resolveShareLink(token, findIn(ctx.admin.db)) })
    return answerShareRequest({ db: ctx.admin.db, kv, client }, limits, check, async ({ link }) =>
        Response.json(link.target)
    )
}, { public: true })

// "open" stands for a good ticket, "ended" for one after its time, "gone" for one of a closed link, and each other text for
// a wrong one
routes.post('/probe/ticket', async (request, ctx) => {
    const { token, limits, isUnknown } = await request.json()
    const client = isUnknown ? null : ctx.client
    const find = findIn(ctx.admin.db)
    const check = async () => {
        if (token.startsWith('gone')) return { link: await resolveShareLink('no token', find) }
        if (token.startsWith('ended')) throw new ShareLinkError('invalid_token', { isAuthentic: true })
        if (!token.startsWith('open')) throw new ShareLinkError('invalid_token')
        return { link: await resolveShareLink(token, find) }
    }
    return answerTicketRequest({ db: ctx.admin.db, kv, client }, limits, check, async ({ link }) =>
        Response.json(link.target)
    )
}, { public: true })
`

// Long, so that no window ends during a test
const windowMs = 60 * 60 * 1000

let app: ScratchApp
let server: TestServer
let directory: string

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-share-request-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/request-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './request-probe'\n")
    server = await startWithLog(directory, binary =>
        startServer({ app: app.dir, env: 'test', binary, trustProxy: true })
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

let made = 0
const tokens = new Set<string>()

/** Limits with counts of their own, and links that no other test has. */
function setUp(max: { network: number; visitor: number }, route = 'request') {
    made += 1
    const limits: ShareLimits = {
        network: { name: `network-${made}`, limit: max.network, windowMs },
        visitor: { name: `visitor-${made}`, limit: max.visitor, windowMs },
    }
    function request(address: string, start: string, isUnknown = false) {
        const token = `${start.replace('-', '')}${made}`.padEnd(64, 'x')
        tokens.add(token)
        const body = JSON.stringify({ token, limits, isUnknown })
        return server.fetchFrom(address, `/api/core/probe/${route}`, { method: 'POST', body })
    }
    /** The status of each of `count` requests, one after the other. */
    async function send(address: string, start = 'open', count = 1, isUnknown = false) {
        const statuses: number[] = []
        for (let sent = 0; sent < count; sent++) {
            const response = await request(address, start, isUnknown)
            await response.text()
            statuses.push(response.status)
        }
        return statuses
    }
    return { request, send }
}

const A = '203.0.113.7'
const B = '203.0.113.8'

test('the types fit the server', () => {
    type Server = Pick<typeof ferrobase, 'kv'> & {
        db: ferrobase.Db
        client: { readonly address: string; readonly network: string } | null
    }
    expectTypeOf<Server>().toExtend<Parameters<typeof answerShareRequest>[0]>()
})

test('`check` cannot give a link that nobody checked', () => {
    type Checked = Awaited<ReturnType<Parameters<typeof answerShareRequest>[2]>>
    expectTypeOf<{ link: ShareLink }>().not.toExtend<Checked>()
    expectTypeOf<{ link: Awaited<ReturnType<typeof resolveShareLink>> }>().toExtend<Checked>()
    expectTypeOf<ShareSession>().toExtend<Checked>()
})

test('one visitor who uses up the limit does not lock out the others', async () => {
    const { send } = setUp({ network: 100, visitor: 2 })
    expect(await send(A, 'open', 4)).toEqual([200, 200, 429, 429])
    expect(await send(B, 'open', 3)).toEqual([200, 200, 429])
    // The count is of the link and the network: this visitor can open another link
    expect(await send(A, 'open-other')).toEqual([200])
})

test('a refusal has the code of a limit, and the time of the wait', async () => {
    const { request, send } = setUp({ network: 100, visitor: 1 })
    expect(await send(A)).toEqual([200])
    const response = await request(A, 'open')
    expect(response.headers.get('retry-after')).toBe('3600')
    expect(await response.json()).toMatchObject({ error: { code: 'too_many_requests' } })
})

test('eleven networks at their limit do not stop the twelfth', async () => {
    const { send } = setUp({ network: 100, visitor: 2 })
    // One /56 has them all, and one customer of a provider can have a /56
    for (let network = 1; network <= 11; network++) {
        const statuses = await send(`2001:db8:1:${network.toString(16)}::1`, 'open', 3)
        expect(statuses, `network ${network}`).toEqual([200, 200, 429])
    }
    expect(await send('2001:db8:1:c::1', 'open', 2)).toEqual([200, 200])
})

test('a flood of wrong tokens stops before the check of the link, for this network only', async () => {
    const { send } = setUp({ network: 3, visitor: 100 })
    expect(await send(A, 'wrong', 2)).toEqual([404, 404])
    // The control: this token makes the check throw, so a 500 says that the check ran
    expect(await send(A, 'fails')).toEqual([500])
    expect(await send(A, 'fails', 2)).toEqual([429, 429])
    expect(await send(A)).toEqual([429])
    expect(await send(B)).toEqual([200])
})

test('the addresses of one IPv6 network share the counts, and another network does not', async () => {
    const { send } = setUp({ network: 100, visitor: 2 })
    expect(await send('2001:db8:1:2::1', 'open')).toEqual([200])
    expect(await send('2001:db8:1:2:ffff::9', 'open', 2)).toEqual([200, 429])
    expect(await send('2001:db8:1:3::1', 'open')).toEqual([200])
})

test('with no known network, all visitors share the limit of one visitor', async () => {
    const { send } = setUp({ network: 1, visitor: 2 })
    expect(await send(A, 'open', 2, true)).toEqual([200, 200])
    expect(await send(B, 'open', 1, true)).toEqual([429])
    // Not the count of a visitor with a network
    expect(await send(B)).toEqual([200])
})

describe('`answerTicketRequest`', () => {
    test('good tickets take nothing of the limit of the guesses', async () => {
        const { send } = setUp({ network: 1, visitor: 3 }, 'ticket')
        expect(await send(A, 'open', 4)).toEqual([200, 200, 200, 429])
        expect(await send(A, 'open-other')).toEqual([200])
        expect(await send(A, 'wrong', 2)).toEqual([401, 429])
    })

    test('a flood of wrong tickets does not close the good ones, or another network', async () => {
        const { send } = setUp({ network: 2, visitor: 100 }, 'ticket')
        expect(await send(A, 'wrong', 4)).toEqual([401, 401, 429, 429])
        expect(await send(A, 'open')).toEqual([200])
        expect(await send(B, 'wrong')).toEqual([401])
    })

    test('the tickets of a closed link are no guesses, and have a limit', async () => {
        const { send } = setUp({ network: 1, visitor: 3 }, 'ticket')
        expect(await send(A, 'gone', 4)).toEqual([404, 404, 404, 429])
        expect(await send(A, 'wrong')).toEqual([401])
        // The limit of another link stays
        expect(await send(A, 'open')).toEqual([200])
    })

    test('ended tickets are no guesses, and have a limit', async () => {
        const { send } = setUp({ network: 1, visitor: 3 }, 'ticket')
        expect(await send(A, 'ended', 4)).toEqual([401, 401, 401, 429])
        expect(await send(A, 'wrong', 2)).toEqual([401, 429])
        expect(await send(B, 'ended')).toEqual([401])
    })

    test('with no known network, a wrong ticket is refused, and the good ones share one count', async () => {
        const { send } = setUp({ network: 1, visitor: 2 }, 'ticket')
        expect(await send(A, 'wrong', 2, true)).toEqual([401, 401])
        expect(await send(A, 'open', 2, true)).toEqual([200, 200])
        expect(await send(B, 'open', 1, true)).toEqual([429])
    })
})

test.each([
    'request',
    'ticket',
])('a read of the owner that fails is a server error with no data, on the route "%s"', async route => {
    const { request } = setUp({ network: 100, visitor: 100 }, route)
    const response = await request(A, 'open-unread')
    const body = await response.text()
    expect(response.status, body).toBe(500)
    // No record of the link, no code of a gone link, and no text of the database
    for (const text of ['record-1', 'link_gone', 'no_such', 'collection']) {
        expect(body, text).not.toContain(text)
    }
})

// The last test: it reads the log of all tests
test('no address and no token is in the log', async () => {
    await server.stop()
    const log = logOf(directory)
    // The control: the log has the error of the route
    expect(log).toContain('the lookup ran')
    expect(log).toContain('share_owner_unreadable')
    expect(tokens.size).toBeGreaterThan(5)
    for (const text of ['203.0.113.', '2001:db8', ...tokens]) {
        expect(log, text).not.toContain(text)
    }
})
