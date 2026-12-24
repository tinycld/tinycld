import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'

const PATH = '/api/core/demo/lead'
const HOUR = 3_600_000

// No client reads a lead, so a function of a package in a copy of the app gives them
const SERVER = `
import { rpc } from 'ferrobase:server'
// Full authority: the test reads what no rule permits
rpc.define('widgets.leads', (_args, ctx) => ctx.admin.db.find('core/demo_leads'))
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

// The limit is for the whole server, and its hour starts with the first lead: each test starts after a full hour
beforeEach(() => server.clock.advance(HOUR))

const post = (body: string, headers: Record<string, string> = {}) =>
    server.fetch(PATH, { method: 'POST', body, headers })

const send = (lead: unknown) => post(JSON.stringify(lead))

/** The leads with this email. */
async function leadsOf(email: string) {
    const { connection } = await clients.signIn('owner')
    const all = (await connection.call('widgets.leads', null)) as Row[]
    return all.filter(lead => lead.email === email)
}

test('a visitor with no session leaves a lead', async () => {
    const lead = { email: 'ann@example.test', reason: 'For my team', source: 'banner_link' }
    const answer = await post(JSON.stringify(lead), { 'user-agent': 'Test browser' })
    expect(answer.status).toBe(204)
    expect(await answer.text()).toBe('')
    const now = await server.clock.advance(0)
    const [stored, ...others] = await leadsOf(lead.email)
    expect(others).toEqual([])
    expect(stored).toMatchObject({ ...lead, user_agent: 'Test browser', ip: null })
    expect(Math.abs(now - Number(stored?.created))).toBeLessThan(60_000)
})

// A header has bytes and no encoding. `fetch` sends é in one byte, which is not UTF-8
test('a browser whose name is not UTF-8 leaves a lead', async () => {
    const email = 'latin@example.test'
    const answer = await post(JSON.stringify({ email }), { 'user-agent': 'Caf\u00e9' })
    expect(answer.status).toBe(204)
    expect(await leadsOf(email)).toMatchObject([{ user_agent: 'Caf\u00e9' }])
})

test('an email has no spaces around it, and a reason is not necessary', async () => {
    expect((await send({ email: ' bob@example.test ', source: 'intro_modal' })).status).toBe(204)
    expect(await leadsOf('bob@example.test')).toEqual([expect.objectContaining({ reason: null })])
})

test('a source that is not known, or is missing, is stored as intro_modal', async () => {
    for (const source of ['newsletter', 7, null, undefined]) {
        expect((await send({ email: 'cat@example.test', source })).status).toBe(204)
    }
    const sources = (await leadsOf('cat@example.test')).map(lead => lead.source)
    expect(sources).toEqual(Array(4).fill('intro_modal'))
})

test('a long reason is cut, and no character is broken', async () => {
    const reasons = [
        ['dan@example.test', 'a'.repeat(2_001), 'a'.repeat(2_000)],
        // The cut is between the two parts of the emoji
        ['eve@example.test', `${'a'.repeat(1_999)}😀`, 'a'.repeat(1_999)],
        ['fay@example.test', `${'a'.repeat(1_998)}😀b`, `${'a'.repeat(1_998)}😀`],
    ] as const
    for (const [email, reason, stored] of reasons) {
        expect((await send({ email, reason })).status).toBe(204)
        expect((await leadsOf(email)).map(lead => lead.reason)).toEqual([stored])
    }
})

test('a reason with half of a character does not break the route', async () => {
    const body = '{"email":"gus@example.test","reason":"a\\ud83d b"}'
    expect((await post(body)).status).toBe(204)
    expect((await leadsOf('gus@example.test')).map(lead => lead.reason)).toEqual(['a\ufffd b'])
})

test('the control characters of a reason go away, and the lines stay', async () => {
    const reasons = [
        ['kim@example.test', 'a\u0000b\u001b[1m\u0085c\r\nd\te', 'ab[1mc\nd\te'],
        ['lee@example.test', '\u0000\u0000', null],
        // They do not count in the length
        ['max@example.test', `${'\u0000'.repeat(500)}${'a'.repeat(2_000)}`, 'a'.repeat(2_000)],
    ] as const
    for (const [email, reason, stored] of reasons) {
        expect((await send({ email, reason })).status).toBe(204)
        expect((await leadsOf(email)).map(lead => lead.reason)).toEqual([stored])
    }
})

test.each([
    ['an email with a NUL character', { email: 'a\u0000b@example.test' }],
    ['no email', { source: 'intro_modal' }],
    ['an empty email', { email: ' ' }],
    ['a text that is no email', { email: 'not-an-email' }],
    ['a name with an email', { email: 'Ann <ann@example.test>' }],
    ['an email that is not a text', { email: 7 }],
    ['an email that is too long', { email: `${'a'.repeat(300)}@example.test` }],
])('%s is refused', async (_name, lead) => {
    const answer = await send(lead)
    expect(answer.status).toBe(400)
    expect(await answer.json()).toMatchObject({
        error: { reason: 'invalid_email', field: 'email' },
    })
})

test.each([
    ['no text', ''],
    ['a text that is not JSON', 'email=ann@example.test'],
    ['a part of a JSON text', '{"email":'],
    ['a list', '[]'],
    ['null', 'null'],
    ['a reason that is not a text', '{"email":"hal@example.test","reason":{"a":1}}'],
])('a body with %s is refused', async (_name, body) => {
    const answer = await post(body)
    expect(answer.status).toBe(400)
    expect(await answer.json()).toMatchObject({ error: { reason: 'invalid_body' } })
})

test('a body that is too large keeps the answer of the server', async () => {
    const answer = await send({ email: 'ida@example.test', reason: 'a'.repeat(1_100_000) })
    expect(answer.status).toBe(413)
})

test('the server takes 20 leads in one hour, also when they come at the same time', async () => {
    const email = 'joe@example.test'
    // A refused body does not count
    expect((await send({ email: 'no' })).status).toBe(400)
    const answers = await Promise.all(Array.from({ length: 30 }, () => send({ email })))
    const statuses = answers.map(({ status }) => status)
    expect(statuses.filter(status => status === 204)).toHaveLength(20)
    expect(statuses.filter(status => status === 429)).toHaveLength(10)
    expect(await leadsOf(email)).toHaveLength(20)

    await server.clock.advance(HOUR)
    expect((await send({ email })).status).toBe(204)
    expect(await leadsOf(email)).toHaveLength(21)
})
