import { once } from 'node:events'
import { appendFileSync, globSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// `widgets` gets the module through a global, because a package cannot import core before G25 closes, and the packages of
// an app share the globals.
const PROBE = `
import { kv, routes } from 'ferrobase:server'
import * as classifier from '@tinycld/core/server/classifier'

globalThis.classifier = classifier

// Each test starts with no spend, no pause, no count of a limit and no setting
routes.post('/probe/reset', async (_request, { admin: { db } }) => {
    for (const { key } of await kv.list({ limit: 1000 })) await kv.delete(key)
    for (const name of ['core/classifier_usage', 'core/settings']) {
        for (const { id } of await db.find(name)) await db.delete(name, id)
    }
    return Response.json(null)
}, { public: true })
routes.get('/probe/kv', async () => Response.json(await kv.list({ limit: 1000 })), { public: true })
`
// The server checks this list for a request in a job of \`widgets\`, also for the code of core
const WIDGETS_MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    capabilities: { fetch: ['127.0.0.1'] },
})
`
const WIDGETS_SERVER = `
import { db, jobs, kv, log, routes } from 'ferrobase:server'

const { autoActionThreshold, classifierAvailable, classifyStep, saveClassification, startClassify } = globalThis.classifier

jobs.define('classify', async ({ payload }) => {
    const { id, state, saves, crashes } = payload
    const crash = async place => {
        if (crashes !== place) return
        if (await kv.set('crashed:' + id, true, { ifAbsent: true })) throw new Error('a crash')
    }
    for (const { user } of saves) {
        if ((await db.get('users', user)) === null) return void (await kv.set('done:' + id, 'no user'))
    }
    const step = await classifyStep(state)
    await crash('after the answer')
    if ('next' in step) {
        const { next, delayMs } = step
        await kv.set('delay:' + id, delayMs)
        await db.transaction(() => jobs.enqueue('classify', { ...payload, state: next }, { delay: delayMs }), {
            key: 'classify-next-step',
        })
        await crash('after the enqueue')
        return
    }
    await db.transaction(async tx => {
        for (const save of saves) {
            await saveClassification(tx, { app: 'widgets', collection: 'widgets/parts', recordId: id, result: step.done, ...save })
        }
    })
    await kv.set('done:' + id, step.done)
})

routes.post('/start', async request => {
    const { id, saves = [], crashes = null, ...asked } = await request.json()
    const state = startClassify({ app: 'widgets', ...asked })
    await jobs.enqueue('classify', { id, state, saves, crashes })
    return Response.json(null)
}, { public: true })
routes.get('/state/:id', async (_request, { params: { id } }) =>
    Response.json({ done: await kv.get('done:' + id), delay: await kv.get('delay:' + id) }), { public: true })
routes.get('/facts', async (_request, { admin }) =>
    Response.json({ available: await classifierAvailable(), threshold: await autoActionThreshold(admin.db) }), { public: true })
`

const KEY = 'test-key'
const HOUR = 60 * 60_000

interface Asked {
    headers: IncomingHttpHeaders
    text: string
    stage: string
    subject: string
}
interface Reply {
    status?: number
    headers?: Record<string, string>
    json?: unknown
}

const asked: Asked[] = []
/** The answers of the next requests. When it is empty, the marks in the evidence give the answer. */
const replies: Reply[] = []
/** While it is set, a request waits for it. */
let hold: Promise<void> | null = null

/** `[jev:<label>]` in the subject, or in the body in the second stage, chooses the option, and `[conf:x]` its confidence. */
function fakeAnswer(headers: IncomingHttpHeaders, text: string): Reply {
    if (headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: text } }
    const { state, questions } = JSON.parse(text)
    const { subject = '', body = '' } = state.record
    const evidence = `${body} ${subject}`
    const options = Object.entries(questions.label.criteria as Record<string, { label: string }>)
    const name = /\[jev:([^\]]+)\]/.exec(evidence)?.[1]
    const choice = subject === 'Hello there' ? 'L0' : options.find(([, o]) => o.label === name)?.[0]
    if (choice === undefined) return { status: 400, json: { error: text } }
    const confidence = Number(/\[conf:([\d.]+)\]/.exec(evidence)?.[1] ?? '0.95')
    const probabilities = Object.fromEntries(options.map(([key]) => [key, key === choice ? 1 : 0]))
    const answers = { label: { choice, confidence, probabilities } }
    return { json: { model: 'fake-jev', answers, usage: { cost: 0.00001 } } }
}

const provider: Server = createServer(async (request, response) => {
    const { headers } = request
    let text = ''
    for await (const chunk of request.setEncoding('utf8')) text += chunk
    const { state } = JSON.parse(text)
    asked.push({ headers, text, stage: state.evidence_stage, subject: state.record.subject })
    const reply = replies.shift() ?? fakeAnswer(headers, text)
    if (hold !== null) await hold
    const type = { 'Content-Type': 'application/json' }
    response.writeHead(reply.status ?? 200, { ...type, ...reply.headers })
    response.end(typeof reply.json === 'string' ? reply.json : JSON.stringify(reply.json ?? {}))
})
// The server under test can drop a connection in the middle of an answer
provider.on('connection', socket => socket.on('error', () => socket.destroy()))

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let member: SignedInClient
/** Each has one wrong part of the configuration. */
type Other = 'noKey' | 'cutKey' | 'wrongEndpoint' | 'wrongKey' | 'noGrant'
const others: Record<Other, TestServer> = {} as never

beforeAll(async () => {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/decide`
    app = makeScratchApp({ 'manifest.ts': WIDGETS_MANIFEST, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    const prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])

    async function start(name: string, address: string, key: string | undefined) {
        // Beside the app, so `app.remove()` removes the log and the data too
        const directory = join(app.dir, '..', name)
        mkdirSync(directory)
        vi.stubEnv('TMPDIR', directory)
        vi.stubEnv('FERROBASE_FETCH_ALLOW_CIDR', '127.0.0.1/32')
        vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_ENDPOINT', address)
        vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_API_KEY', key)
        try {
            return await startWithLog(directory, binary =>
                startServer({ app: app.dir, env: 'test', binary, prebuilt })
            )
        } finally {
            vi.unstubAllEnvs()
        }
    }
    logs = join(app.dir, '../main')
    server = await start('main', endpoint, `${KEY}\n`)
    others.noKey = await start('noKey', endpoint, undefined)
    others.cutKey = await start('cutKey', endpoint, 'first-part\nlast-part')
    others.wrongEndpoint = await start('wrongEndpoint', 'http://provider.example/decide', KEY)
    others.wrongKey = await start('wrongKey', endpoint, 'another-key')
    others.noGrant = await start('noGrant', endpoint.replace('127.0.0.1', 'localhost'), KEY)
    clients = testClients(server)
    boss = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    for (const each of [server, ...Object.values(others)]) await each?.stop()
    provider.closeAllConnections()
    provider.close()
    app?.remove()
})

async function request(path: string, body?: unknown, to = server) {
    const response = await fetch(`${to.url}/api/${path}`, {
        ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
    })
    expect(response.status, path).toBe(200)
    return response.json()
}

beforeEach(async () => {
    await request('core/probe/reset', {})
    asked.length = 0
    replies.length = 0
})
afterEach(() => {
    hold = null
})

const OPTIONS = ['Reply', 'Junk'].map(name => ({
    id: `id of ${name}`,
    label: `label of ${name}`,
    name,
    assignWhen: `It is ${name}`,
    autoAction: name === 'Junk',
}))

interface Start {
    subject: string
    body?: string
    needsFull?: boolean
    labels?: typeof OPTIONS
    saves?: Row[]
    crashes?: 'after the answer' | 'after the enqueue'
    metadata?: Record<string, string>
}

async function start({ subject, metadata, ...rest }: Start, to = server) {
    const id = newId()
    const all = { id, labels: OPTIONS, metadata: { subject, ...metadata }, ...rest }
    await request('widgets/start', all, to)
    return id
}

const stateOf = (id: string, to = server) => request(`widgets/state/${id}`, undefined, to)

/** Runs the jobs until the classification has its end. */
async function finish(id: string, to = server) {
    for (let round = 0; round < 20; round++) {
        await to.jobs.idle()
        const { done, delay } = await stateOf(id, to)
        if (done !== null) return done
        // A job that failed waits too
        await to.clock.advance(Math.max(delay ?? 0, 60_000))
    }
    throw new Error(`the classification has no end\n${logOf(logs).slice(-4_000)}`)
}
const classify = async (given: Start, to = server) => finish(await start(given, to), to)

const save = (name: string, value: number | string) =>
    insert(boss, 'core/settings', { id: newId(), app: 'core', name: `classifier.${name}`, value })
const usage = () => rows(boss, 'core/classifier_usage')
const stages = () => asked.map(({ stage }) => stage)
const verify = async (to: SignedInClient = boss) =>
    to.connection.call('core.classifierVerify', null)
const status = async (to: SignedInClient = boss) =>
    to.connection.call('core.classifierStatus', null)

const SURE = 'A thing [jev:Junk]'
const UNSURE = 'A thing [jev:Reply] [conf:0.4]'

describe('a classification', () => {
    test('that is sure uses one request, and its cost is counted', async () => {
        expect(await classify({ subject: SURE, body: 'The text' })).toEqual({
            label: 'Junk',
            option: OPTIONS[1],
            confidence: 0.95,
            probabilities: { Reply: 0, Junk: 1 },
            argmaxMismatch: false,
            model: 'fake-jev',
            stage: 'metadata',
            costUsd: 0.00001,
            error: null,
        })
        expect(stages()).toEqual(['metadata_only'])
        expect(asked[0].text).not.toContain('The text')
        expect(asked[0].headers.authorization).toBe(`Bearer ${KEY}`)
        const [row, ...more] = await usage()
        expect(more).toEqual([])
        expect(row).toMatchObject({ calls: 1 })
        expect(row.cost_usd).toBeCloseTo(0.00001, 12)
    })

    test('that is not sure sends the body too, and counts both costs', async () => {
        const done = await classify({ subject: UNSURE, body: '[jev:Junk] [conf:0.8]' })
        expect(done).toMatchObject({ label: 'Junk', stage: 'full', confidence: 0.8, error: null })
        expect(done.costUsd).toBeCloseTo(0.00002, 12)
        expect(stages()).toEqual(['metadata_only', 'full'])
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })

    test('with no body ends after the first request', async () => {
        const done = await classify({ subject: UNSURE })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata' })
        expect(asked).toHaveLength(1)
    })

    test('asks for the body before an automatic action that is not sure enough', async () => {
        const subject = 'A thing [jev:Junk] [conf:0.8]'
        const body = 'The text'
        expect(await classify({ subject, body })).toMatchObject({ stage: 'metadata' })
        expect(await classify({ subject, body, needsFull: true })).toMatchObject({ stage: 'full' })
        // This option has no automatic action
        const other = { subject: 'A thing [jev:Reply] [conf:0.8]', body, needsFull: true }
        expect(await classify(other)).toMatchObject({ stage: 'metadata' })
    })

    test('makes at most four requests: each stage can be repeated one time', async () => {
        replies.push({ status: 503 })
        replies.push({ json: answerOf('L0', 0.4) }, { status: 503 }, { status: 503 })
        const done = await classify({ subject: SURE, body: 'The text' })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata', error: null })
        expect(stages()).toEqual(['metadata_only', 'metadata_only', 'full', 'full'])
    })

    test('keeps the first answer and both costs when the second request fails', async () => {
        replies.push({ json: answerOf('L0', 0.4) }, { status: 400, json: { usage: { cost: 0.5 } } })
        const done = await classify({ subject: UNSURE, body: 'The text' })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata', error: null })
        expect(done.costUsd).toBeCloseTo(0.50001, 9)
        const [row] = await usage()
        expect(row.cost_usd).toBeCloseTo(0.50001, 9)
    })

    test('with options that are too large makes no request', async () => {
        const labels = Array.from({ length: 20 }, (_, index) => ({
            ...OPTIONS[0],
            name: `x${index}`,
            assignWhen: 'w'.repeat(2_000),
        }))
        expect(await classify({ subject: SURE, labels })).toEqual({
            error: 'payload_too_large',
            costUsd: 0,
        })
        expect(asked).toEqual([])
    })

    test('in a job of a package that may not reach the provider has no cost and no repeat', async () => {
        const id = await start({ subject: SURE }, others.noGrant)
        expect(await finish(id, others.noGrant)).toEqual({ error: 'unavailable', costUsd: 0 })
        expect((await stateOf(id, others.noGrant)).delay).toBeNull()
        const texts = ['may not reach the provider', 'capability_missing']
        expect(linesOf(join(app.dir, '../noGrant'), ...texts)).toHaveLength(1)
        expect(asked).toEqual([])
    })

    test('refuses a list of options that has no choice', async () => {
        for (const labels of [[], [OPTIONS[0]], [OPTIONS[0], OPTIONS[0]]]) {
            const body = JSON.stringify({ id: newId(), labels, metadata: {} })
            const response = await fetch(`${server.url}/api/widgets/start`, {
                method: 'POST',
                body,
            })
            expect(response.status).toBe(500)
        }
    })
})

function answerOf(choice: 'L0' | 'L1', confidence: number) {
    const probabilities = { L0: 0, L1: 0, [choice]: 1 }
    return { answers: { label: { choice, confidence, probabilities } }, usage: { cost: 0.00001 } }
}

describe('a request that fails', () => {
    test('is repeated one time, after the time that the provider says', async () => {
        replies.push({ status: 503, headers: { 'Retry-After': '3' } })
        const id = await start({ subject: SURE })
        await server.jobs.idle()
        expect(asked).toHaveLength(1)
        expect(await stateOf(id)).toEqual({ done: null, delay: 3_000 })
        expect(await finish(id)).toMatchObject({ label: 'Junk', error: null })
        expect(asked).toHaveLength(2)
    })

    test('waits at least half a second, and ends after the second failure', async () => {
        replies.push({ status: 429 }, { status: 500 })
        const id = await start({ subject: SURE })
        expect(await finish(id)).toMatchObject({ error: 'provider_unavailable' })
        expect((await stateOf(id)).delay).toBe(500)
        expect(asked).toHaveLength(2)
    })

    test.each([
        [{ status: 400 }, 'request_rejected'],
        [{ json: 'nope' }, 'invalid_json'],
        [{ json: `"${'x'.repeat(1024 * 1024)}"` }, 'invalid_json'],
    ])('with an answer that no repeat changes is not repeated', async (reply, error) => {
        replies.push(reply)
        const done = await classify({ subject: SURE })
        expect(done.error).toBe(error)
        // The provider did not say the cost, so the estimate stays
        expect(done.costUsd).toBeGreaterThan(0)
        const [row] = await usage()
        expect(row.cost_usd).toBeCloseTo(done.costUsd, 12)
        expect(asked).toHaveLength(1)
    })

    test('does not follow another address', async () => {
        const { port } = provider.address() as AddressInfo
        const Location = `http://127.0.0.1:${port}/other`
        replies.push({ status: 307, headers: { Location } })
        expect(await classify({ subject: SURE })).toMatchObject({ error: 'request_rejected' })
        expect(asked).toHaveLength(1)
    })

    test('with no answer keeps its estimated cost', async () => {
        let release = () => {}
        hold = new Promise(resolve => {
            release = resolve
        })
        const id = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        provider.closeAllConnections()
        release()
        hold = null
        const done = await finish(id)
        expect(done).toMatchObject({ label: 'Junk', error: null })
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 2 })
        expect(row.cost_usd).toBeCloseTo(done.costUsd, 12)
        expect(done.costUsd).toBeGreaterThan(0.00001)
    })

    test('with an answer that takes too long is ended before the job ends', async () => {
        let release = () => {}
        hold = new Promise(resolve => {
            release = resolve
        })
        const id = await start({ subject: SURE })
        await untilPasses(async () => expect((await stateOf(id)).delay).toBe(500))
        hold = null
        release()
        expect(await finish(id)).toMatchObject({ label: 'Junk', error: null })
        // The first run of the job went to its end: a second run would ask again
        expect(asked).toHaveLength(2)
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })

    test('in a job that runs again is asked and counted again', async () => {
        const done = await classify({ subject: SURE, crashes: 'after the answer' })
        expect(done).toMatchObject({ label: 'Junk', costUsd: 0.00001 })
        expect(asked).toHaveLength(2)
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 2 })
        expect(row.cost_usd).toBeCloseTo(0.00002, 12)
    })

    test('in a job that runs again after its enqueue has one next job', async () => {
        // Two costs, so the two runs have two payloads for the next job
        for (const cost of [0.00001, 0.00002])
            replies.push({ status: 503, json: { usage: { cost } } })
        const done = await classify({ subject: SURE, crashes: 'after the enqueue' })
        expect(done).toMatchObject({ label: 'Junk', error: null })
        await server.clock.advance(HOUR)
        await server.jobs.idle()
        expect(asked).toHaveLength(3)
    })
})

test('a classification for a user who is gone makes no request', async () => {
    expect(await classify({ subject: SURE, saves: [{ user: newId() }] })).toBe('no user')
    expect(asked).toEqual([])
})

test('a cost far above the estimate is counted and has a line in the log', async () => {
    const text = 'the provider gave a cost far above the estimate'
    const before = linesOf(logs, text).length
    await classify({ subject: SURE })
    expect(linesOf(logs, text)).toHaveLength(before)
    replies.push({ json: { ...answerOf('L1', 0.9), usage: { cost: 1e9 } } })
    expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk', costUsd: 1e9 })
    expect(linesOf(logs, text)).toHaveLength(before + 1)
    expect(await classify({ subject: SURE })).toMatchObject({ error: 'budget_exceeded' })
})

describe('a pause', () => {
    test.each([
        [401, 'authentication_failed', 'auth_failed'],
        [402, 'insufficient_credits', 'no_credits'],
        [403, 'access_denied', 'access_denied'],
    ])('starts with the status %d, and ends with a check that works', async (code, error, state) => {
        replies.push({ status: code })
        expect(await classify({ subject: SURE })).toMatchObject({ error })
        expect(await status()).toEqual({ available: false, state, hasKey: true })
        expect(await status(member)).toEqual({ available: false })
        expect(await request('widgets/facts')).toMatchObject({ available: false })
        // No time ends it
        await server.clock.advance(40 * 24 * HOUR)
        expect(await classify({ subject: SURE })).toEqual({ error: 'unavailable', costUsd: 0 })
        expect(asked).toHaveLength(1)

        replies.push({ status: 503 })
        expect(await verify()).toEqual({ ok: false, error: 'provider_unavailable' })
        expect(await status()).toMatchObject({ state })
        expect(await verify()).toEqual({ ok: true, error: '' })
        expect(await status()).toEqual({ available: true, state: 'ok', hasKey: true })
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
    })

    test('in the second stage keeps the first answer', async () => {
        replies.push({ json: answerOf('L0', 0.4) }, { status: 402 })
        const done = await classify({ subject: UNSURE, body: 'The text' })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata', error: null })
        expect(await status()).toMatchObject({ available: false, state: 'no_credits' })
    })
})

describe('the budget', () => {
    test('of 0 makes no request', async () => {
        await save('monthly_budget_usd', 0)
        expect(await classify({ subject: SURE })).toEqual({ error: 'budget_exceeded', costUsd: 0 })
        expect(asked).toEqual([])
        expect(await usage()).toEqual([])
    })

    test('that ends before the second stage keeps the first answer', async () => {
        await save('monthly_budget_usd', 1)
        replies.push({ json: { ...answerOf('L0', 0.4), usage: { cost: 1 } } })
        const done = await classify({ subject: UNSURE, body: 'The text' })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata', costUsd: 1, error: null })
        expect(asked).toHaveLength(1)
    })

    test('starts again with the next month', async () => {
        await save('monthly_budget_usd', 1)
        replies.push({ json: { ...answerOf('L1', 0.9), usage: { cost: 1 } } })
        await classify({ subject: SURE })
        expect(await classify({ subject: SURE })).toMatchObject({ error: 'budget_exceeded' })
        await server.clock.advance(31 * 24 * HOUR)
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
        expect(await usage()).toHaveLength(2)
    })

    test('gives its last part to one of two jobs', async () => {
        replies.push({ status: 400 })
        const { costUsd: estimate } = await classify({ subject: SURE })
        await request('core/probe/reset', {})
        await save('monthly_budget_usd', estimate * 1.5)
        asked.length = 0
        let release = () => {}
        hold = new Promise(resolve => {
            release = resolve
        })
        const first = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        // The first request has no answer yet
        const second = await start({ subject: SURE })
        await untilPasses(async () => {
            const { done } = await stateOf(second)
            expect(done).toEqual({ error: 'budget_exceeded', costUsd: 0 })
        })
        release()
        expect(await finish(first)).toMatchObject({ label: 'Junk' })
        expect(asked).toHaveLength(1)
    })

    test('has the default for a wrong setting', async () => {
        await save('monthly_budget_usd', -1)
        await save('auto_action_threshold', 0.2)
        await save('full_evidence_threshold', '0.1')
        expect(await request('widgets/facts')).toEqual({ available: true, threshold: 0.9 })
        const done = await classify({ subject: UNSURE, body: '[jev:Junk]' })
        expect(done).toMatchObject({ stage: 'full' })
    })

    test('and the thresholds are those of the settings', async () => {
        await save('auto_action_threshold', 0.6)
        await save('full_evidence_threshold', 0.3)
        expect(await request('widgets/facts')).toEqual({ available: true, threshold: 0.6 })
        const done = await classify({ subject: UNSURE, body: '[jev:Junk]' })
        expect(done).toMatchObject({ stage: 'metadata' })
    })
})

describe('the check of the connection', () => {
    test('works with no budget left, and its cost counts', async () => {
        await save('monthly_budget_usd', 0)
        expect(await verify()).toEqual({ ok: true, error: '' })
        expect(asked).toMatchObject([{ subject: 'Hello there', stage: 'metadata_only' }])
        expect(await usage()).toMatchObject([{ calls: 1 }])
    })

    test('is only for an owner and an admin', async () => {
        expect(await verify(await clients.signIn('admin'))).toEqual({ ok: true, error: '' })
        const guest = await clients.signIn('guest')
        for (const user of [member, guest]) {
            await expect(verify(user)).rejects.toMatchObject({ reason: 'forbidden' })
        }
        expect(asked).toHaveLength(1)
        await expect(status(guest)).rejects.toMatchObject({ reason: 'forbidden' })
        expect(await status(member)).toEqual({ available: true })
    })

    test('runs 10 times in an hour for the organization', async () => {
        // The window is fixed, so it must not end in the middle of the test
        const now = await server.clock.advance(0)
        await server.clock.advance(HOUR - (now % HOUR))
        const admin = await clients.signIn('admin')
        for (let count = 0; count < 5; count++) {
            for (const user of [boss, admin]) expect(await verify(user)).toMatchObject({ ok: true })
        }
        expect(await verify()).toEqual({ ok: false, error: 'too_many_requests' })
        expect(asked).toHaveLength(10)
        await server.clock.advance(HOUR)
        expect(await verify()).toMatchObject({ ok: true })
    })

    test.each([
        ['noKey', 'missing_key', { available: false, state: 'ok', hasKey: false }],
        ['cutKey', 'missing_key', { available: false, state: 'ok', hasKey: false }],
        ['wrongEndpoint', 'invalid_endpoint', { available: false, state: 'ok', hasKey: true }],
        [
            'wrongKey',
            'authentication_failed',
            { available: false, state: 'auth_failed', hasKey: true },
        ],
    ] as const)('says what is wrong: %s', async (name, error, expected) => {
        const clientsOfOther = testClients(others[name])
        try {
            const owner = await clientsOfOther.signIn('owner')
            expect(await verify(owner)).toEqual({ ok: false, error })
            expect(await status(owner)).toEqual(expected)
            const done = await classify({ subject: SURE }, others[name])
            expect(done).toEqual({ error: 'unavailable', costUsd: 0 })
        } finally {
            clientsOfOther.close()
        }
        expect(asked).toHaveLength(name === 'wrongKey' ? 1 : 0)
    })

    test('a key with a line end in it has one line in the log, with no part of the key', () => {
        const directory = join(app.dir, '../cutKey')
        expect(linesOf(directory, 'classifierApiKey', 'character')).toHaveLength(1)
        expect(logOf(directory)).not.toMatch(/(first|last)-part/)
    })

    test('a wrong endpoint has one line in the log, with no address', () => {
        const directory = join(app.dir, '../wrongEndpoint')
        expect(linesOf(directory, 'classifierEndpoint has no effect')).toHaveLength(1)
        expect(logOf(directory)).not.toContain('provider.example')
    })
})

describe('the saved result', () => {
    const own = (id: string) => async (user: SignedInClient) =>
        (await rows(user, 'core/classifications')).filter(row => row.record_id === id)

    async function makeOption() {
        const label = newId()
        const color = 'red'
        await insert(boss, 'core/labels', { id: label, name: label, color, scope: 'shared' })
        const id = newId()
        const row = { id, app: 'widgets', name: id, label, assign_when: 'Junk' }
        await insert(boss, 'core/classifier_labels', row)
        return { id, label, name: 'Junk', assignWhen: 'Junk', autoAction: false }
    }

    test('is one row for a record and a user, and a new result replaces it', async () => {
        const option = await makeOption()
        const labels = [OPTIONS[0], option]
        const saves: Row[] = [
            { user: member.id, appliedAction: 'archive', preview: true },
            { user: boss.id },
        ]
        const id = await start({ subject: SURE, labels, saves })
        await finish(id)
        const read = own(id)
        const [row, ...more] = await read(member)
        expect(more).toEqual([])
        expect(row).toMatchObject({
            app: 'widgets',
            collection: 'widgets/parts',
            classifier_label: option.id,
            label_name: 'Junk',
            confidence: 0.95,
            probabilities: { Reply: 0, Junk: 1 },
            stage: 'metadata',
            model: 'fake-jev',
            cost_usd: 0.00001,
            preview: true,
            applied_action: 'archive',
            error: null,
        })
        expect(await read(boss)).toMatchObject([{ preview: false, applied_action: null }])

        replies.push({ status: 400 })
        await request('widgets/start', {
            id,
            labels,
            metadata: { subject: SURE },
            saves: [{ user: member.id }],
        })
        await server.jobs.idle()
        const [failed, ...others] = await read(member)
        expect(others).toEqual([])
        expect(failed).toMatchObject({
            id: row.id,
            classifier_label: null,
            label_name: null,
            confidence: null,
            probabilities: null,
            stage: null,
            model: null,
            preview: false,
            applied_action: null,
            error: 'request_rejected',
        })
    })

    test('keeps the name of an option that is gone', async () => {
        const option = await makeOption()
        await remove(boss, 'core/classifier_labels', option.id)
        const labels = [OPTIONS[0], option]
        const id = await start({ subject: SURE, labels, saves: [{ user: member.id }] })
        await finish(id)
        expect(await own(id)(member)).toMatchObject([
            { classifier_label: null, label_name: 'Junk', error: null },
        ])
    })
})

test('the key is in no log, answer or stored value, and the evidence is in no log', async () => {
    const secret = 'evidence-of-the-test'
    // The provider can repeat what it got
    for (const code of [400, 401]) {
        replies.push({ status: code, json: { error: `${KEY} ${secret}` } })
        const done = await classify({ subject: `${SURE} ${secret}`, saves: [{ user: member.id }] })
        expect(JSON.stringify(done)).not.toContain(KEY)
        replies.push({ status: code, json: { error: KEY } })
        expect(JSON.stringify([await verify(), await status()])).not.toContain(KEY)
    }
    const log = logOf(logs)
    // The log has the failures, so the next checks look at something
    expect(linesOf(logs, 'a request to the provider failed', '401')).not.toEqual([])
    expect(log).not.toContain(KEY)
    expect(log).not.toContain(secret)
    expect(JSON.stringify(await request('core/probe/kv'))).not.toContain(KEY)
    const files = globSync(join(logs, '*/db/**')).filter(path => statSync(path).isFile())
    expect(files.length).toBeGreaterThan(0)
    for (const path of files) expect(readFileSync(path).includes(KEY), path).toBe(false)
})
