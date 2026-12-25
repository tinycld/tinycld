import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { settleJobs, startWithJobs, untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// The sources of the server code of core. `widgets` gives one of its own
const PROBE = `
import { kv, routes } from 'ferrobase:server'
import { DELIVERY_LIMIT } from '@tinycld/core/server/internal/webhooks/receive'
import { allowRequest } from '@tinycld/core/server/rate-limit'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'

const handledBy = source => kv.list({ prefix: 'handled:' + source + ':', limit: 1000 })

function probe(name, { act = () => {}, ...parts } = {}) {
    provideWebhookSource(name, {
        secret: async () => 'the-secret-of-the-test',
        async handle({ event, body, id }) {
            const runs = (await handledBy(name)).filter(row => row.value.id === id).length + 1
            const start = body.slice(0, 100)
            const row = { event, id, start, length: body.length }
            await kv.set('handled:' + name + ':' + crypto.randomUUID(), row)
            await act({ body, runs })
        },
        ...parts,
    })
}

const failWith = body => {
    throw Object.assign(new TypeError('cannot use ' + body), { code: 'bad_payload' })
}

const external = {
    signatureHeader: 'X-Hub-Signature-256',
    deliveryId: headers => headers.get('X-Hub-Delivery'),
}

probe('probe')
probe('hub', { external: { ...external, eventHeader: 'X-Hub-Event' } })
probe('no-events', { external })
probe('no-secret', { secret: async () => null })
probe('empty-secret', { secret: async () => '' })
probe('broken-secret', { secret: async () => { throw new Error('no the-secret-of-the-test') } })
probe('flaky', { act: ({ body, runs }) => runs === 1 && failWith(body) })
probe('broken', { act: ({ body }) => failWith(body) })
probe('greedy', { act: () => { const all = []; for (;;) all.push('x'.repeat(100_000) + all.length) } })
probe('slow', { act: ({ runs }) => runs === 1 && new Promise(() => {}) })

routes.get('/probe/handled/:source', async (_request, ctx) =>
    Response.json((await handledBy(ctx.params.source)).map(row => row.value)), { public: true })
routes.get('/probe/rows/:source', async (_request, ctx) =>
    Response.json(await ctx.admin.db.find('core/webhook_deliveries', { where: { source: { _eq: ctx.params.source } } })), { public: true })
// Many in one transaction: with a commit for each, a busy machine can pass the 10 s of the call
routes.post('/probe/use/:count', async (_request, ctx) => {
    const { db } = ctx.admin
    let passed = 0
    for (let left = Number(ctx.params.count); left > 0; left -= 50) {
        await db.transaction(async () => {
            for (let i = 0; i < Math.min(50, left); i++) {
                if (await allowRequest({ db, kv }, DELIVERY_LIMIT, 'probe')) passed++
            }
        })
    }
    return Response.json(passed)
}, { public: true })
`

const WIDGETS_MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    secrets: { hook: { description: 'The secret of the webhook' } },
})
`
const WIDGETS_SERVER = `
import { kv, routes, secrets } from 'ferrobase:server'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'

provideWebhookSource('widgets', {
    secret: () => secrets.get('hook'),
    handle: ({ body }) => kv.set('got', body),
})
routes.get('/got', async () => Response.json(await kv.get('got')), { public: true })
`

const SECRET = 'the-secret-of-the-test'
const MINUTE = 60_000
const HOUR = 60 * MINUTE

let app: ScratchApp
let logs: string
let server: TestServer
let big: TestServer

beforeAll(async () => {
    app = makeScratchApp({ 'manifest.ts': WIDGETS_MANIFEST, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    const prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])
    // Beside the app, so `app.remove()` removes the log too
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    vi.stubEnv('FERROBASE_PKG_WIDGETS_HOOK', 'the-secret-of-widgets')
    const start = (binary: string) => startServer({ app: app.dir, env: 'test', binary, prebuilt })
    server = await startWithJobs(() => startWithLog(logs, start))
    vi.stubEnv('FERROBASE_ROUTES_BODY_LIMIT_MB', '4')
    big = await start(app.binary)
    vi.unstubAllEnvs()
})

afterAll(async () => {
    await server?.stop()
    await big?.stop()
    app?.remove()
})

// The window of the limit starts with the first delivery, so after a full window no test has the count of the one before
beforeEach(() => server.clock.advance(MINUTE))
// Many tests send a delivery and look only at the answer. Its job must not end in a later test
afterEach(() => settleJobs(server))

type Body = string | Uint8Array<ArrayBuffer>

/** What our own format signs with the body. The time is in seconds, as a text. */
interface Stamp {
    id: string
    time: string
    event: string
}

const hmac = (secret: string, ...parts: Body[]) => {
    const hash = createHmac('sha256', secret)
    for (const part of parts) hash.update(part)
    return `sha256=${hash.digest('hex')}`
}
const sign = (body: Body, { id, time, event }: Stamp, secret = SECRET) =>
    hmac(secret, `v1\n${id}\n${time}\n${event}\n`, body)

/** The time of the server, which the tests move. `later` is in ms. */
const timeOf = async (to: TestServer, later = 0) =>
    String(Math.floor(((await to.clock.advance(0)) + later) / 1000))

const headersOf = ({ id, time, event }: Stamp, signature: string | null) => ({
    ...(id && { 'X-TinyCld-Delivery': id }),
    ...(time && { 'X-TinyCld-Timestamp': time }),
    ...(event && { 'X-TinyCld-Event': event }),
    ...(signature !== null && { 'X-TinyCld-Signature-256': signature }),
})

async function deliver(
    source: string,
    body: Body,
    headers: Record<string, string>,
    { url }: TestServer = server
) {
    const address = `${url}/api/core/webhooks/${source}`
    const response = await fetch(address, { method: 'POST', body, headers })
    return { status: response.status, json: await response.json() }
}

interface Sent extends Partial<Stamp> {
    signature?: string | null
    secret?: string
    headers?: Record<string, string>
    to?: TestServer
}

/** Sends a delivery in our own format, with a correct signature, a new id and the time of now, or with those given. */
async function post(source: string, body: Body, sent: Sent = {}) {
    const { id = newId(), event = '', secret, headers, to = server } = sent
    const stamp = { id, event, time: sent.time ?? (await timeOf(to)) }
    const { signature = sign(body, stamp, secret) } = sent
    return deliver(source, body, { ...headersOf(stamp, signature), ...headers }, to)
}

/** Sends a delivery in the format of an outside sender. */
const postToHub = (body: Body, headers: Record<string, string> = {}, source = 'hub') =>
    deliver(source, body, {
        'X-Hub-Delivery': newId(),
        'X-Hub-Signature-256': hmac(SECRET, body),
        ...headers,
    })

async function read(path: string) {
    const response = await fetch(`${server.url}/api/${path}`)
    expect(response.status, path).toBe(200)
    return response.json()
}

const handled = (source: string): Promise<Row[]> => read(`core/probe/handled/${source}`)
const stored = (source: string): Promise<Row[]> => read(`core/probe/rows/${source}`)

async function ofId(list: Promise<Row[]>, field: string, id: string) {
    return (await list).filter(row => row[field] === id)
}

const OK = { status: 200, json: { ok: true } }
const DUPLICATE = { status: 200, json: { ok: true, duplicate: true } }
const REFUSED = {
    status: 403,
    json: { error: { code: 'invalid_signature', message: 'The signature is not correct.' } },
}

describe('a signed delivery', () => {
    test('is stored, answered, and given to its source one time', async () => {
        const id = newId()
        const event = 'mail.received'
        expect(await post('probe', '{"a":"ü"}', { id, event })).toEqual(OK)
        await settleJobs(server)
        // A sender that repeats it signs it again, with a new time
        await server.clock.advance(HOUR)
        expect(await post('probe', '{"a":"ü"}', { id, event })).toEqual(DUPLICATE)
        await settleJobs(server)
        expect(await ofId(handled('probe'), 'id', id)).toEqual([
            { event: 'mail.received', id, start: '{"a":"ü"}', length: 9 },
        ])
        // The row stays, so that a later repeat is known. The body does not
        expect(await ofId(stored('probe'), 'delivery_id', id)).toMatchObject([
            { source: 'probe', event: 'mail.received', body: null },
        ])
    })

    test('two at the same time with one id make one row and one job', async () => {
        const id = newId()
        const answers = await Promise.all([1, 2, 3].map(() => post('probe', 'x', { id })))
        expect(answers.filter(({ json }) => json.duplicate)).toHaveLength(2)
        expect(answers).toContainEqual(OK)
        await settleJobs(server)
        expect(await ofId(handled('probe'), 'id', id)).toHaveLength(1)
    })

    test('one id of two sources is two deliveries', async () => {
        const id = newId()
        expect(await post('probe', 'x', { id })).toEqual(OK)
        expect(await postToHub('x', { 'X-Hub-Delivery': id })).toEqual(OK)
        await settleJobs(server)
        for (const source of ['probe', 'hub']) {
            expect(await ofId(handled(source), 'id', id), source).toHaveLength(1)
        }
    })

    test('can have its signature in upper case', async () => {
        const stamp = { id: newId(), time: await timeOf(server), event: '' }
        const signature = sign('x', stamp).replace(/[0-9a-f]{64}$/, hex => hex.toUpperCase())
        expect(await post('probe', 'x', { ...stamp, signature })).toEqual(OK)
    })

    test('can be some minutes old, or from a clock that is some minutes fast', async () => {
        for (const later of [-4 * MINUTE, 4 * MINUTE]) {
            const time = await timeOf(server, later)
            expect(await post('probe', 'x', { time }), `${later}`).toEqual(OK)
        }
    })

    test('needs no session, and comes from each origin with each content type', async () => {
        const headers = {
            Origin: 'https://provider.test',
            'Sec-Fetch-Site': 'cross-site',
            Cookie: 'a=b',
            'Content-Type': 'application/x-www-form-urlencoded',
        }
        expect(await post('probe', 'a=1', { headers })).toEqual(OK)
    })

    test('with an empty body, or with a mark at its start, has the body as it was sent', async () => {
        const id = newId()
        expect(await post('probe', '', { id })).toEqual(OK)
        const marked = newId()
        expect(await post('probe', '\ufeff{}', { id: marked })).toEqual(OK)
        await settleJobs(server)
        expect(await ofId(handled('probe'), 'id', id)).toMatchObject([{ start: '', length: 0 }])
        expect(await ofId(handled('probe'), 'id', marked)).toMatchObject([{ start: '\ufeff{}' }])
    })

    test('goes to a package with the secret and the objects of the package', async () => {
        const secret = 'the-secret-of-widgets'
        expect(await post('widgets', 'for widgets', { secret })).toEqual(OK)
        await settleJobs(server)
        expect(await read('widgets/got')).toBe('for widgets')
        expect(await post('widgets', 'for widgets')).toEqual(REFUSED)
    })
})

describe('a delivery in the format of an outside sender', () => {
    test('needs a signature of the body only', async () => {
        const id = newId()
        const headers = { 'X-Hub-Delivery': id, 'X-Hub-Event': 'push' }
        expect(await postToHub('{"a":1}', headers)).toEqual(OK)
        expect(await postToHub('{"a":1}', headers)).toEqual(DUPLICATE)
        await settleJobs(server)
        expect(await ofId(handled('hub'), 'id', id)).toEqual([
            { event: 'push', id, start: '{"a":1}', length: 7 },
        ])
    })

    test('has an empty event when the source names no header for it', async () => {
        const headers = { 'X-Hub-Delivery': newId(), 'X-Hub-Event': 'push' }
        expect(await postToHub('x', headers, 'no-events')).toEqual(OK)
        await settleJobs(server)
        expect(await handled('no-events')).toMatchObject([{ event: '' }])
    })

    test('is refused with another body, with our own format, and with no id', async () => {
        const wrong = { 'X-Hub-Signature-256': hmac(SECRET, 'another body') }
        expect(await postToHub('x', wrong)).toEqual(REFUSED)
        expect(await post('hub', 'x')).toEqual(REFUSED)
        const noId = { status: 400, json: { error: { code: 'no_delivery_id' } } }
        expect(await postToHub('x', { 'X-Hub-Delivery': '' })).toMatchObject(noId)
        // A source of our own format takes no signature of the body only
        const ofBody = { signature: hmac(SECRET, 'x') }
        expect(await post('probe', 'x', ofBody)).toEqual(REFUSED)
    })
})

/** The log has the values of a line as JSON in a text, so each quote has a backslash. */
const refusalLines = (source: string, cause: string) =>
    linesOf(logs, 'webhooks.receive', cause, `source\\":\\"${source}\\"`)

const storedIds = async () => (await stored('probe')).map(row => row.delivery_id)

describe('a refusal', () => {
    test('of an unknown source is a 404', async () => {
        for (const source of ['nobody', 'Probe', 'toString']) {
            expect(await post(source, 'x'), source).toEqual({
                status: 404,
                json: { error: { code: 'not_found', message: 'There is no such source.' } },
            })
        }
    })

    test('is the same for a bad signature and for a source with no secret', async () => {
        const body = 'refused'
        const stamp = { id: newId(), time: await timeOf(server), event: '' }
        const correct = sign(body, stamp)
        for (const signature of [
            null,
            '',
            sign(body, stamp, 'wrong'),
            sign('another body', stamp),
            correct.slice('sha256='.length),
            correct.replace('sha256', 'sha1'),
            'sha256=',
            correct.slice(0, -2),
            `${correct}00`,
            `sha256=${'z'.repeat(64)}`,
        ]) {
            const sent = { ...stamp, signature }
            expect(await post('probe', body, sent), `${signature}`).toEqual(REFUSED)
        }
        for (const source of ['no-secret', 'empty-secret', 'broken-secret']) {
            for (const signature of [correct, sign(body, stamp, ''), null]) {
                const sent = { ...stamp, signature }
                expect(await post(source, body, sent), source).toEqual(REFUSED)
            }
            expect(await stored(source)).toEqual([])
        }
        expect(await ofId(stored('probe'), 'delivery_id', stamp.id)).toEqual([])
    })

    // Else a person who saw one signed request could send it again with another id, and it would run again
    test('comes for a correct signature with another id, event or time', async () => {
        const stamp = { id: newId(), time: await timeOf(server), event: 'paid' }
        const signature = sign('x', stamp)
        const before = await storedIds()
        for (const other of [
            { id: newId() },
            { id: '' },
            { event: 'refunded' },
            { event: '' },
            { time: String(Number(stamp.time) + 1) },
            { time: `0${stamp.time}` },
            { time: '' },
        ]) {
            const sent = { ...stamp, ...other, signature }
            expect(await post('probe', 'x', sent), JSON.stringify(other)).toEqual(REFUSED)
        }
        // The same bytes in all, with a part of the body in the event
        const moved = { ...stamp, event: 'pai', signature }
        expect(await post('probe', 'd\nx', moved)).toEqual(REFUSED)
        expect(await storedIds()).toEqual(before)
        expect(await post('probe', 'x', { ...stamp, signature })).toEqual(OK)
    })

    // The row of an id is deleted after 7 days, and the same request would be new again
    test('comes for a signed time that is not of now, with a line in the log', async () => {
        await server.clock.advance(HOUR)
        const before = await storedIds()
        const lines = () => refusalLines('probe', 'its time is not')
        const count = lines().length
        const now = Number(await timeOf(server))
        for (const time of [
            await timeOf(server, -6 * MINUTE),
            await timeOf(server, 6 * MINUTE),
            '',
            'now',
            '1e9',
            `${now}.5`,
            `+${now}`,
            `-${now}`,
            // In ms
            `${now}000`,
            '9'.repeat(400),
        ]) {
            expect(await post('probe', 'x', { time }), time).toEqual(REFUSED)
        }
        expect(await storedIds()).toEqual(before)
        expect(lines()).toHaveLength(count + 1)
    })

    test('comes for two headers with a correct signature', async () => {
        const stamp = { id: newId(), time: await timeOf(server), event: '' }
        const signature = sign('x', stamp)
        const sender = request(`${server.url}/api/core/webhooks/probe`, {
            method: 'POST',
            // `fetch` would send them as one line
            headers: {
                ...headersOf(stamp, null),
                'X-TinyCld-Signature-256': [signature, signature],
            },
        })
        sender.end('x')
        const [answer] = await once(sender, 'response')
        answer.resume()
        expect(answer.statusCode).toBe(403)
    })

    test.each([
        ['no-secret', 'has no secret'],
        ['empty-secret', 'has no secret'],
        ['broken-secret', 'has no secret'],
        ['probe', 'signature is not correct'],
    ])('of %s writes one line in an hour: "%s"', async (source, cause) => {
        await server.clock.advance(HOUR)
        const lines = () => refusalLines(source, cause)
        const before = lines().length
        const send = () => post(source, 'x', { signature: null })
        // At one time, so that more than one of them finds no mark of a line
        expect(await Promise.all(Array.from({ length: 10 }, send))).toEqual(Array(10).fill(REFUSED))
        expect(await send()).toEqual(REFUSED)
        expect(lines()).toHaveLength(before + 1)
        await server.clock.advance(HOUR)
        expect(await send()).toEqual(REFUSED)
        expect(lines()).toHaveLength(before + 2)
    })

    test('comes for a body over 1 MiB, and not for one of 1 MiB', async () => {
        const id = newId()
        const most = 'x'.repeat(1_048_576)
        expect(await post('probe', most, { id })).toEqual(OK)
        await settleJobs(server)
        expect(await ofId(handled('probe'), 'id', id)).toMatchObject([{ length: 1_048_576 }])
        const tooLarge = { status: 413, json: { error: { code: 'too_large' } } }
        expect(await post('probe', `${most}x`, { signature: null })).toMatchObject(tooLarge)
        // A server that an operator lets take larger bodies
        expect(await post('probe', `${most}x`, { to: big })).toMatchObject(tooLarge)
        expect(await post('probe', most, { to: big })).toEqual(OK)
    })

    test('comes for a delivery with no id, which could not be told from a repeat', async () => {
        const noId = { status: 400, json: { error: { code: 'no_delivery_id' } } }
        expect(await post('probe', 'x', { id: '' })).toMatchObject(noId)
        expect(await post('probe', 'x', { id: '', signature: null })).toEqual(REFUSED)
    })

    test('comes for a signed body that is no text', async () => {
        const notText = { status: 400, json: { error: { code: 'not_text' } } }
        const invalid = Uint8Array.of(0x7b, 0xff, 0x7d)
        expect(await post('probe', invalid)).toMatchObject(notText)
        expect(await post('probe', 'a\0b')).toMatchObject(notText)
        expect(await post('probe', invalid, { signature: null })).toEqual(REFUSED)
    })

    test('comes after 300 signed deliveries of one source in a minute', async () => {
        const used = await fetch(`${server.url}/api/core/probe/use/298`, { method: 'POST' })
        expect(await used.json()).toBe(298)
        const id = newId()
        expect(await post('probe', 'x', { id })).toEqual(OK)
        for (let count = 0; count < 3; count++) {
            expect(await post('probe', 'x', { signature: null })).toEqual(REFUSED)
        }
        // A repeat counts too
        expect(await post('probe', 'x', { id })).toEqual(DUPLICATE)
        // The sender can drop these, so the operator must see it: one line for all of them
        const lines = () => refusalLines('probe', 'too many')
        expect(lines()).toEqual([])
        for (let count = 0; count < 3; count++) {
            expect(await post('probe', 'x')).toMatchObject({
                status: 429,
                json: { error: { code: 'too_many_requests' } },
            })
        }
        expect(lines()).toHaveLength(1)
        expect(await postToHub('x')).toEqual(OK)
        // The limit of a source runs on this clock, so the move would end a delivery that is at work
        await settleJobs(server)
        await server.clock.advance(MINUTE)
        expect(await post('probe', 'x')).toEqual(OK)
    })
})

// These tests look at the state between two tries, so they use `idle`, which does not wait for the next one
describe('the job of a delivery', () => {
    /** A try can pass a limit of time before the source gets the delivery. Then the source gets it in a later try. */
    async function firstFailure(source: string) {
        await server.jobs.idle()
        for (let tries = 1; tries < 12 && (await handled(source)).length === 0; tries++) {
            await server.clock.advance(HOUR)
            await server.jobs.idle()
        }
    }

    test('runs again when the source fails', async () => {
        const id = newId()
        expect(await post('flaky', 'private body', { id })).toEqual(OK)
        await firstFailure('flaky')
        expect(await ofId(handled('flaky'), 'id', id)).toHaveLength(1)
        expect(await stored('flaky')).toMatchObject([{ body: 'private body' }])
        // The provider sends it again while the first one waits
        expect(await post('flaky', 'private body', { id })).toEqual(DUPLICATE)
        await server.jobs.idle()
        expect(await handled('flaky')).toHaveLength(1)
        await settleJobs(server, { expected: 'the webhook source flaky failed: TypeError' })
        expect(await handled('flaky')).toHaveLength(2)
        expect(await stored('flaky')).toMatchObject([{ body: null }])
        await server.clock.advance(HOUR)
        await settleJobs(server)
        expect(await handled('flaky')).toHaveLength(2)
    })

    test('gives up after 12 runs, with one line in the log and no body', async () => {
        const id = newId()
        const before = linesOf(logs, 'job_attempt_failed', 'webhook-delivery').length
        expect(await post('broken', 'private body', { id })).toEqual(OK)
        await server.jobs.idle()
        const givenUp = () => linesOf(logs, 'webhooks.deliver', id)
        const failed = () => linesOf(logs, 'job_attempt_failed', 'webhook-delivery').slice(before)
        for (let runs = 1; runs < 12; runs++) {
            // A run that passed a limit of time can end before the source gets the delivery
            expect(failed()).toHaveLength(runs)
            const ofSource = failed().filter(line => line.includes('webhook source broken failed'))
            expect((await handled('broken')).length).toBeGreaterThanOrEqual(ofSource.length)
            expect(givenUp()).toEqual([])
            await server.clock.advance(HOUR)
            await server.jobs.idle()
        }
        const all = (await handled('broken')).length
        expect(all).toBeGreaterThan(0)
        expect(all).toBeLessThanOrEqual(12)
        expect(givenUp()).toHaveLength(1)
        expect(givenUp()[0]).toContain('ERROR')
        for (const text of ['broken', 'TypeError', 'bad_payload']) {
            expect(givenUp()[0]).toContain(text)
        }
        expect(await stored('broken')).toMatchObject([{ body: null }])
        await server.clock.advance(2 * HOUR)
        await server.jobs.idle()
        expect(await handled('broken')).toHaveLength(all)
    })

    // Nothing can catch this end, so the run itself cannot write that it is the last one
    test('gives up after 12 runs that fill the memory, and deletes the body', async () => {
        const id = newId()
        expect(await post('greedy', 'private body', { id })).toEqual(OK)
        await settleJobs(server, { expected: 'out_of_memory' })
        const all = (await handled('greedy')).length
        expect(all).toBeGreaterThan(0)
        expect(all).toBeLessThanOrEqual(12)
        expect(await stored('greedy')).toMatchObject([{ body: null }])
        const lines = linesOf(logs, 'webhooks.deliver', id)
        expect(lines).toHaveLength(1)
        expect(lines[0]).toContain('greedy')
    })

    test('ends a source that takes too long, and runs it again', async () => {
        const id = newId()
        expect(await post('slow', 'x', { id })).toEqual(OK)
        await untilPasses(async () => expect(await handled('slow')).toHaveLength(1))
        // The first one is still at work
        expect(await post('slow', 'x', { id })).toEqual(DUPLICATE)
        await server.clock.advance(8_000)
        await server.jobs.idle()
        expect(await stored('slow')).toMatchObject([{ body: 'x' }])
        expect(linesOf(logs, 'job_attempt_failed', 'TimeoutError')).not.toEqual([])
        await settleJobs(server, { expected: 'the webhook source slow failed: TimeoutError' })
        expect(await handled('slow')).toHaveLength(2)
        expect(await stored('slow')).toMatchObject([{ body: null }])
    })

    test('leaves no body and no secret in the log', () => {
        expect(logOf(logs)).toContain('job_attempt_failed')
        expect(logOf(logs)).not.toContain('private body')
        expect(logOf(logs)).not.toContain('the-secret-of')
    })
})
