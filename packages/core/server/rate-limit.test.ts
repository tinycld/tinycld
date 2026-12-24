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

// JSON has no NaN and no Infinity, so a test sends such a number as text
const numbers = rule =>
    Object.fromEntries(
        Object.entries(rule).map(([field, value]) => [field, field !== 'name' ? Number(value) : value])
    )

routes.post('/probe/allow', async (request, ctx) => {
    const { rule, key } = await request.json()
    // A route with no user has no transaction of its own rules, and these routes read and write no record
    try {
        return Response.json({ passed: await allowRequest({ db: ctx.admin.db, kv }, numbers(rule), key) })
    } catch (error) {
        return Response.json({ thrown: error.message }, { status: 500 })
    }
}, { public: true })
// The clock of the server moves on, so only a fixed Date.now() can name the last millisecond of a window
routes.post('/probe/last-ms', async (request, ctx) => {
    const { rule } = await request.json()
    const writes = []
    const recorded = {
        ...kv,
        set: (entry, count, options) => {
            writes.push({ count, ttl: options.ttl })
            return kv.set(entry, count, options)
        },
    }
    // The engine does not take a new \`Date.now\`, so the whole \`Date\` is replaced
    const Real = Date
    const last = (Math.floor(Real.now() / rule.windowMs) + 1) * rule.windowMs - 1
    globalThis.Date = class extends Real {
        static now() {
            return last
        }
    }
    try {
        const passed = await allowRequest({ db: ctx.admin.db, kv: recorded }, rule, 'a')
        return Response.json({ passed, writes })
    } finally {
        globalThis.Date = Real
    }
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

test('a window starts with the first request, also with one between two hours', async () => {
    const rule = newRule(1, HOUR)
    await server.clock.advance(HOUR / 2)
    expect(await limits(rule, 2)).toEqual([true, false])
    await server.clock.advance(HOUR / 2 + 60_000)
    expect(await allow(rule)).toBe(false)
    await server.clock.advance(HOUR / 2)
    expect(await allow(rule)).toBe(true)
})

test('the entry of a window of a cost is gone after the window', async () => {
    const rule = { ...newRule(2), cost: 1 }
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
    expect(await allow({ ...rule, cost: 1 })).toBe(false)
})

test('two rule names and two keys do not share a count', async () => {
    const first = newRule(1)
    const second = newRule(1)
    expect(await limits(first, 2, 'a')).toEqual([true, false])
    expect(await limits(first, 2, 'b')).toEqual([true, false])
    expect(await limits(second, 2, 'a')).toEqual([true, false])
})

// The transactions run one after the other, and each call of the server has a time limit. So the requests are few: with
// many, a busy machine makes the last one too late, and the test is then about the machine. 20 and 12 are sufficient:
// with no transaction, all 20 read the count before the first write, and all 20 pass.
//
// To prove that the test of a cost sees the fault, call the body of `server.db.transaction` in `allowRequest` with no
// transaction (`return (async () => { … })()`). The test must then fail in each of 5 runs. It did on 2026-12-23. With no
// cost, the count is that of `kv.limit`, and the test shows that it is atomic
test.each([
    ['with no cost', {}],
    ['with a cost', { cost: 1 }],
])('requests %s at the same time cannot pass the limit together', async (_case, cost) => {
    const rule = { ...newRule(12), ...cost }
    const passed = await Promise.all(Array.from({ length: 20 }, () => allow(rule)))
    expect(passed.filter(Boolean)).toHaveLength(12)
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

test('a cost larger than the limit does not pass an empty window', async () => {
    const rule = newRule(2)
    expect(await allow({ ...rule, cost: 3 })).toBe(false)
    expect(await limits({ ...rule, cost: 1 }, 3)).toEqual([true, true, false])
})

test('a request with a cost in the last millisecond of a window counts', async () => {
    const response = await post('last-ms', { rule: { ...newRule(2), cost: 1 } })
    expect(await response.json()).toEqual({ passed: true, writes: [{ count: 1, ttl: 1 }] })
})

test.each([
    ['with a NUL', 'a\u0000b', 'a\u0000c'],
    ['long', `${'x'.repeat(2000)}a`, 'x'.repeat(2000)],
])('a key %s does not share the count of its neighbor', async (_case, key, neighbor) => {
    const rule = newRule(1)
    expect(await allow(rule, key)).toBe(true)
    expect(await allow(rule, neighbor)).toBe(true)
})

async function thrown(rule: Record<string, string | number>) {
    const response = await post('allow', { rule, key: 'a' })
    expect(response.status).toBe(500)
    return (await response.json()).thrown
}

// With `:` in a name, the rule `forms` with the key `submit:a` is the entry of the rule `forms:submit` with the key `a`
test('a rule name with a colon throws', async () => {
    expect(await thrown({ name: 'forms:submit', limit: 1, windowMs: 60_000 })).toBe(
        'rate limit "forms:submit": name must not contain ":"'
    )
})

test.each([
    ['limit', 0],
    ['limit', 1.5],
    ['limit', 'NaN'],
    ['limit', 1_000_001],
    ['windowMs', 0],
    ['windowMs', 1.5],
    ['windowMs', 'NaN'],
    ['windowMs', 2_592_000_001],
])('a rule with %s %s throws and counts nothing', async (field, value) => {
    const rule = newRule(1)
    expect(await thrown({ ...rule, [field]: value })).toContain(`${field} must be`)
    expect(await limits(rule, 2)).toEqual([true, false])
})

test.each([
    ['cost', -1],
    ['cost', 'NaN'],
    ['cost', 'Infinity'],
    ['limit', 'NaN'],
    ['limit', 'Infinity'],
    ['windowMs', 1.5],
])('a rule of a cost with %s %s throws and counts nothing', async (field, value) => {
    const rule = { ...newRule(1), cost: 1 }
    expect(await thrown({ ...rule, [field]: value })).toContain(`${field} must be`)
    expect(await limits(rule, 2)).toEqual([true, false])
})

test('a cost of zero, a window of 30 days and a limit of 1,000,000 are permitted', async () => {
    const rule = newRule(1, 2_592_000_000)
    expect(await limits(rule, 2)).toEqual([true, false])
    expect(await allow({ ...rule, cost: 0 })).toBe(true)
    expect(await limits({ ...rule, cost: 1 }, 2)).toEqual([true, false])
    expect(await allow(newRule(1_000_000))).toBe(true)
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
