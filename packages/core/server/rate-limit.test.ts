import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'

// The request limits in the engine of the server. Only core can import `rate-limit`, so the routes are in the server
// code of core of a copy of the app.

const ROUTES = `
import { kv, routes } from 'ferrobase:server'
import { allowRequest, tooManyRequests } from './rate-limit'

routes.post('/probe/allow', async (request, ctx) => {
    const { rule, key } = await request.json()
    // A route with no user has no transaction of its own rules, and these routes read and write no record
    return Response.json({ passed: await allowRequest({ db: ctx.admin.db, kv }, rule, key) })
}, { public: true })
routes.post('/probe/refuse', async request => tooManyRequests((await request.json()).windowMs), { public: true })
routes.get('/probe/keys', async () => Response.json((await kv.list({ prefix: 'limit' })).map(row => row.key)), {
    public: true,
})
`

const HOUR = 3_600_000

interface Rule {
    name: string
    limit: number
    windowMs: number
    cost?: number
}

let app: ScratchApp
let server: TestServer
let rules = 0

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/limit-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './limit-probe'\n")
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

// The windows are fixed: a test that starts near the end of one would get a new count in its middle
beforeEach(async () => {
    const now = await server.clock.advance(0)
    await server.clock.advance(HOUR - (now % HOUR))
})

async function post(path: string, body: unknown) {
    return fetch(`${server.url}/api/core/probe/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
}

/** A rule with a name of its own, so that no test reads the count of another. */
const newRule = (limit: number, windowMs = 60_000): Rule => ({
    name: `rule${++rules}`,
    limit,
    windowMs,
})

async function allow(rule: Rule, key = 'a') {
    const response = await post('allow', { rule, key })
    expect(response.status, await response.clone().text()).toBe(200)
    const { passed } = await response.json()
    return passed
}

async function limits(rule: Rule, times: number, key = 'a') {
    const passed: boolean[] = []
    for (let i = 0; i < times; i++) passed.push(await allow(rule, key))
    return passed
}

async function storedKeys(): Promise<string[]> {
    const response = await fetch(`${server.url}/api/core/probe/keys`)
    return response.json()
}

test('a window takes as many requests as the limit, and the next window starts at zero', async () => {
    const rule = newRule(2)
    expect(await limits(rule, 3)).toEqual([true, true, false])
    await server.clock.advance(60_000)
    expect(await limits(rule, 1)).toEqual([true])
})

test('the entry of a window is gone after the window', async () => {
    const rule = newRule(2)
    await allow(rule)
    const own = (key: string) => key.startsWith(`limit:${rule.name}:a:`)
    expect((await storedKeys()).filter(own)).toHaveLength(1)
    await server.clock.advance(60_000)
    expect((await storedKeys()).filter(own)).toHaveLength(0)
})

test('a refused request does not count', async () => {
    const rule = newRule(5)
    expect(await allow({ ...rule, cost: 3 })).toBe(true)
    expect(await allow({ ...rule, cost: 3 })).toBe(false)
    expect(await allow({ ...rule, cost: 2 })).toBe(true)
    expect(await allow(rule)).toBe(false)
})

test('two rule names and two keys do not share a count', async () => {
    const first = newRule(1)
    const second = newRule(1)
    expect(await limits(first, 2, 'a')).toEqual([true, false])
    expect(await limits(first, 2, 'b')).toEqual([true, false])
    expect(await limits(second, 2, 'a')).toEqual([true, false])
})

test('requests at the same time cannot pass the limit together', async () => {
    const rule = newRule(60)
    const passed = await Promise.all(Array.from({ length: 100 }, () => allow(rule)))
    expect(passed.filter(Boolean)).toHaveLength(60)
})

test.each([
    ['empty', ''],
    ['too long for kv', 'x'.repeat(2000)],
    ['too long only in bytes', '\u20ac'.repeat(300)],
    ['with a NUL', 'a\u0000b'],
    ['with half a surrogate pair', 'a\ud800b'],
])('a key that is %s has a count', async (_case, key) => {
    expect(await limits(newRule(1), 2, key)).toEqual([true, false])
})

test('two long keys with the same start do not share a count', async () => {
    const rule = newRule(1)
    const start = 'x'.repeat(2000)
    expect(await allow(rule, `${start}a`)).toBe(true)
    expect(await allow(rule, `${start}b`)).toBe(true)
})

test.each([
    [60_000, '60'],
    [1_500, '2'],
    [10, '1'],
])('a refusal of a window of %i ms says to retry after %s s', async (windowMs, seconds) => {
    const response = await post('refuse', { windowMs })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe(seconds)
    expect(await response.json()).toEqual({
        error: { code: 'too_many_requests', message: 'Too many requests. Try again later.' },
    })
})
