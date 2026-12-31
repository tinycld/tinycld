import { once } from 'node:events'
import { appendFileSync, globSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import type {
    ClassificationOptions,
    ClassifyResult,
    TaxonomyLabel,
} from '@tinycld/core/server/classifier'
import { USERS_AT_ONCE } from '@tinycld/core/server/internal/classifier/chunks'
import { FIRST_STEP } from '@tinycld/core/server/internal/classifier/steps'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    isLimitOfTime,
    settleJobs,
    startWithJobs,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const PROBE = `
import { hooks, jobs, kv, routes } from 'ferrobase:server'

const open = { public: true }

// Each test starts with no spend, no pause, no setting and no request. The count of a limit stays
routes.post('/probe/reset', async (_request, { admin: { db } }) => {
    for (const { key } of await kv.list({ limit: 1000 })) await kv.delete(key)
    for (const name of ['core/classifier_usage', 'core/settings', 'core/classifier_requests']) {
        for (const { id } of await db.find(name)) await db.delete(name, id)
    }
    return Response.json(null)
}, open)
routes.get('/probe/kv', async () => Response.json(await kv.list({ limit: 1000 })), open)
routes.post('/probe/kv', async request => {
    const { key, value } = await request.json()
    if (value === null) await kv.delete(key)
    else await kv.set(key, value)
    return Response.json(null)
}, open)
routes.post('/probe/enqueue', async request => {
    const { name, payload } = await request.json()
    await jobs.enqueue(name, payload)
    return Response.json(null)
}, open)
routes.get('/probe/rows/:name/:record', async (_request, { params, admin: { db } }) =>
    Response.json(await db.find('core/' + params.name, { where: { record_id: { _eq: params.record } } })), open)
routes.post('/probe/add-request', async (request, { admin: { db } }) => {
    const rows = await request.json()
    await db.batch(rows.map(record => ({ create: 'core/classifier_requests', record })))
    return Response.json(null)
}, open)
routes.post('/probe/rows', async (request, { admin: { db } }) => {
    const { name, records } = await request.json()
    return Response.json(await db.find('core/' + name, { where: { record_id: { _in: records } }, limit: 1000 }))
}, open)
routes.post('/probe/age-request', async (request, { admin: { db } }) => {
    const { id, created } = await request.json()
    await db.update('core/classifier_requests', id, { created })
    return Response.json(null)
}, open)
routes.post('/probe/labels', async (request, { admin: { db } }) => {
    const { user, options } = await request.json()
    const made = []
    for (const [position, { name, assignWhen, autoAction }] of options.entries()) {
        const { id: label } = await db.create('core/labels', { name: 'label ' + name, color: 'red', scope: user ? 'personal' : 'shared', user })
        const { id } = await db.create('core/classifier_labels', { app: 'widgets', name, label, assign_when: assignWhen, auto_action: autoAction, position, user })
        made.push({ id, label, name, assignWhen, autoAction })
    }
    return Response.json(made)
}, open)

// The save of the results fails while the test wants it
hooks.beforeCommit('core/classifications', async () => {
    if (await kv.get('no save')) throw new Error('no save now')
})
// The first write after a request fails while the test wants it: the one that puts the real cost in the place of the estimate
hooks.beforeCommit('core/classifier_usage', async ({ changes }) => {
    const isCost = changes.some(({ record, old }) => record && old && record.calls === old.calls)
    if (isCost && (await kv.get('no cost'))) throw new Error('no cost now')
})
`
const WIDGETS_SCHEMA = `
import { and, collection, defineSchema, eq, exists, relation, text, user } from '@ferrobase/client/schema'
const readers = collection({ fields: { part: text({ required: true }), reader: relation('users', { required: true }) } })
export default defineSchema({
    readers,
    // Each row asks for a classification of its part, from the place that it names
    asks: collection({ fields: { part: text({ required: true }), user: text({ required: true }), place: text({ required: true }) } }),
    parts: collection({
        fields: { title: text(), body: text(), mode: text() },
        rules: { read: row => exists(readers, each => and(eq(each.part, row.id), eq(each.reader, user.id))) },
    }),
})
`
// The start of a text that is only in the evidence. The two parts are in no file as one text
const PRIVATE = 'private-evidence'
const WIDGETS_SERVER = `
import { db, hooks, jobs, kv, routes } from 'ferrobase:server'
import { autoActionThreshold, classifierAvailable, provideClassification, requestClassification } from '@tinycld/core/server/classifier'

const open = { public: true }
const PRIVATE = ['private', 'evidence'].join('-')
const failWith = part => { throw Object.assign(new TypeError('cannot use ' + part.title), { code: 'bad_part' }) }
const listOf = async key => (await kv.get(key)) ?? []

// The packages of an app share the globals. The requests of core have the key, so they must not use this function
globalThis.fetch = async () => { throw new Error('the fetch of a package') }

provideClassification('widgets', {
    options: async ({ id }) => {
        const options = (await kv.get('options:' + id)) ?? undefined
        if (options?.fails) throw new Error('no options')
        return options
    },
    async evidence({ recordId, users }, { stage }) {
        await kv.set('evidence:' + recordId, ((await kv.get('evidence:' + recordId)) ?? 0) + 1)
        const readers = []
        for (const user of users) {
            if (await db.as(user).get('widgets/parts', recordId)) readers.push(user.id)
        }
        if (readers.length === 0) return []
        const part = await db.get('widgets/parts', recordId)
        const { mode } = part
        if (mode === 'throws' || mode === 'throws in ' + stage) failWith(part)
        const runs = await kv.get('evidence:' + recordId)
        if (mode === 'throws one time' && runs === 1) failWith(part)
        if (mode === 'throws one time in full' && stage === 'full' && runs === 2) failWith(part)
        if (mode === 'hangs one time' && runs === 1) await new Promise(() => {})
        if (mode === 'spins') for (;;) {}
        if (mode === 'wrong form') return [{ users: readers, metadata: { subject: 5 } }]
        const metadata = { subject: part.title, note: PRIVATE + ' of ' + stage }
        // The body is there in both stages, and core sends it only in the second one
        const { body } = part
        if (mode === 'another user') return [{ users: [...readers, 'somebody'], metadata, body }]
        if (mode === 'two groups of one user') return [{ users: readers, metadata, body }, { users: readers, metadata, body }]
        if (mode === 'own texts') return readers.map(id => ({ users: [id], metadata: { ...metadata, to: id }, body }))
        // Core joins these again
        if (mode === 'no groups') return readers.map(id => ({ users: [id], metadata, body }))
        return [{ users: readers, metadata, body }]
    },
    async onResult({ collection, recordId, user, result, preview }) {
        const key = 'results:' + recordId + ':' + user.id
        const before = await listOf(key)
        await kv.set(key, [...before, { collection, role: user.role, result, preview }])
        const part = await db.get('widgets/parts', recordId)
        // The record can be gone before its result comes
        if (part === null) return
        const isFirst = before.length === 0
        if (part.mode === 'result throws' || (part.mode === 'result throws one time' && isFirst)) failWith(part)
        if (part.mode === 'result throws for an owner' && user.role === 'owner') failWith(part)
        if (part.mode === 'archives after a throw' && isFirst) failWith(part)
        if (part.mode === 'archives after a throw' && !preview) return 'archive'
        if (part.mode === 'result hangs one time' && isFirst) await new Promise(() => {})
        if (part.mode === 'archives one time') return isFirst ? 'archive' : undefined
        if (part.mode === 'gives a text') return 'Archived ' + part.title
    },
})

routes.post('/make', async (request, { admin: { db } }) => {
    const { part, readers = [], asks, undo, spinMs = 0 } = await request.json()
    try {
        await db.transaction(async tx => {
            if (part) await tx.create('widgets/parts', part)
            if (readers.length > 0) {
                await tx.batch(readers.map(reader => ({ create: 'widgets/readers', record: { part: part.id, reader } })))
            }
            for (const ask of asks) await requestClassification(tx, { app: 'widgets', collection: 'widgets/parts', ...ask })
            // A job that is no part of the transaction has time to run before the commit, and then finds no request
            for (const end = Date.now() + spinMs; Date.now() < end; );
            if (undo) throw new Error('undone')
        })
    } catch (error) { return Response.json(error.message) }
    return Response.json('made')
}, open)
const askFrom = (tx, { part, user }) =>
    requestClassification(tx, { app: 'widgets', collection: 'widgets/parts', recordId: part, users: [user] })
hooks.before('widgets/asks', 'create', async ({ record, db: tx }) => {
    if (record.place === 'a before hook') await askFrom(tx, record)
})
hooks.beforeCommit('widgets/asks', async ({ changes, db: tx }) => {
    for (const { record } of changes) {
        if (record?.place === 'a beforeCommit hook') await askFrom(tx, record)
    }
})
hooks.after('widgets/asks', 'create', async ({ record }) => {
    if (record.place === 'an after hook') await db.transaction(tx => askFrom(tx, record))
    if (record.place === 'a job') await jobs.enqueue('ask', record)
})
jobs.define('ask', async ({ payload }) => {
    await db.transaction(tx => askFrom(tx, payload), { key: 'ask-for-a-classification' })
})
routes.post('/ask-from', async (request, { admin: { db } }) => {
    const { asks, undo } = await request.json()
    try {
        await db.transaction(async tx => {
            for (const ask of asks) await tx.create('widgets/asks', ask)
            if (undo) throw new Error('undone')
        })
    } catch (error) { return Response.json(error.message) }
    return Response.json('made')
}, open)
routes.post('/delete-part',async (request, { admin: { db } }) => {
    await db.delete('widgets/parts', (await request.json()).id)
    return Response.json(null)
}, open)
routes.post('/take-access', async (request, { admin: { db } }) => {
    const { part, user } = await request.json()
    for (const { id } of await db.find('widgets/readers', { where: { part: { _eq: part }, reader: { _eq: user } } })) {
        await db.delete('widgets/readers', id)
    }
    return Response.json(null)
}, open)
routes.post('/options', async request => {
    const { user, options } = await request.json()
    if (options === null) await kv.delete('options:' + user)
    else await kv.set('options:' + user, options)
    return Response.json(null)
}, open)
routes.get('/results/:id/:user', async (_request, { params: { id, user } }) => Response.json(await listOf('results:' + id + ':' + user)), open)
routes.post('/results-of-many/:user', async (request, { params: { user } }) =>
    Response.json(await Promise.all((await request.json()).map(id => listOf('results:' + id + ':' + user)))), open)
routes.get('/evidence/:id', async (_request, { params: { id } }) => Response.json((await kv.get('evidence:' + id)) ?? 0), open)
routes.get('/facts', async (_request, { admin }) =>
    Response.json({ available: await classifierAvailable(), threshold: await autoActionThreshold(admin.db) }), open)
`

const KEY = 'test-key'
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

interface Asked {
    headers: IncomingHttpHeaders
    text: string
    stage: string
    subject: string
    options: string[]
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
let release = () => {}

const optionsOf = (questions: { label: { criteria: Record<string, { label: string }> } }) =>
    Object.entries(questions.label.criteria).map(([key, { label }]) => ({ key, label }))

/** `[jev:<label>]` in the subject, or in the body in the second stage, chooses the option, and `[conf:x]` its confidence. */
function fakeAnswer(headers: IncomingHttpHeaders, text: string): Reply {
    if (headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: text } }
    const { state, questions } = JSON.parse(text)
    const { subject = '', body = '' } = state.record
    const evidence = `${body} ${subject}`
    const options = optionsOf(questions)
    const name = /\[jev:([^\]]+)\]/.exec(evidence)?.[1]
    const choice =
        subject === 'Hello there' ? 'L0' : options.find(({ label }) => label === name)?.key
    if (choice === undefined) return { status: 400, json: { error: text } }
    const confidence = Number(/\[conf:([\d.]+)\]/.exec(evidence)?.[1] ?? '0.95')
    const probabilities = Object.fromEntries(
        options.map(({ key }) => [key, key === choice ? 1 : 0])
    )
    const answers = { label: { choice, confidence, probabilities } }
    return { json: { model: 'fake-jev', answers, usage: { cost: 0.00001 } } }
}

const provider: Server = createServer(async (request, response) => {
    const { headers } = request
    let text = ''
    for await (const chunk of request.setEncoding('utf8')) text += chunk
    const { state, questions } = JSON.parse(text)
    asked.push({
        headers,
        text,
        stage: state.evidence_stage,
        subject: state.record.subject,
        options: optionsOf(questions).map(({ label }) => label),
    })
    const reply = replies.shift() ?? fakeAnswer(headers, text)
    if (hold !== null) await hold
    const type = { 'Content-Type': 'application/json' }
    response.writeHead(reply.status ?? 200, { ...type, ...reply.headers })
    response.end(typeof reply.json === 'string' ? reply.json : JSON.stringify(reply.json ?? {}))
})
// The server under test can drop a connection in the middle of an answer
provider.on('connection', socket => socket.on('error', () => socket.destroy()))

/** Each request waits until the test calls `release`, or ends. */
function holdRequests() {
    hold = new Promise(resolve => {
        release = () => {
            hold = null
            resolve()
        }
    })
}

const OPTIONS = ['Reply', 'Junk'].map(name => ({
    name,
    assignWhen: `It is ${name}`,
    autoAction: name === 'Junk',
}))

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let member: SignedInClient
/** The labels of the organization. */
let labels: TaxonomyLabel[]
/** Each has one wrong part of the configuration. */
type Other = 'noKey' | 'cutKey' | 'wrongEndpoint' | 'wrongKey' | 'noAddress'
const others: Record<Other, TestServer> = {} as never

beforeAll(async () => {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/decide`
    // The manifest of `widgets` has no `capabilities`: the request is one of core
    app = makeScratchApp({ 'schema.ts': WIDGETS_SCHEMA, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    const prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])

    async function start(
        name: string,
        address: string,
        key: string | undefined,
        range = '127.0.0.1/32'
    ) {
        // Beside the app, so `app.remove()` removes the log and the data too
        const directory = join(app.dir, '..', name)
        mkdirSync(directory)
        vi.stubEnv('TMPDIR', directory)
        vi.stubEnv('FERROBASE_FETCH_ALLOW_CIDR', range)
        vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_ENDPOINT', address)
        vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_API_KEY', key)
        try {
            return await startWithJobs(() =>
                startWithLog(directory, binary =>
                    startServer({ app: app.dir, env: 'test', binary, prebuilt })
                )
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
    // Another range, so the server refuses the address of the provider
    others.noAddress = await start('noAddress', endpoint, KEY, '10.0.0.0/8')
    labels = await makeLabels(OPTIONS)
    for (const other of Object.values(others)) await makeLabels(OPTIONS, null, other)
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

const request = (path: string, body?: unknown, to = server) =>
    withLog(to, async () => {
        const response = await fetch(`${to.url}/api/${path}`, {
            ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
        })
        expect(response.status, path).toBe(200)
        return response.json()
    })

const makeLabels = (
    options: typeof OPTIONS,
    user: string | null = null,
    to = server
): Promise<TaxonomyLabel[]> => request('core/probe/labels', { user, options }, to)
const setOptions = (user: string, options: (ClassificationOptions & { fails?: boolean }) | null) =>
    request('widgets/options', { user, options })
const setKv = (key: string, value: unknown) => request('core/probe/kv', { key, value })
const newUser = async (role = 'member') => (await server.signIn({ role })).id
/** One after the other: the test server does not make 50 users at one time. */
async function newUsers(count: number) {
    const users: string[] = []
    while (users.length < count) users.push(await newUser())
    // Do not remove this wait (G105). Each new user starts `after` hooks, and each of these loads the server code on the
    // threads of the routes. On a busy machine, the next call waits behind 100 loads, and gets a 500 (its limit of 10 s)
    // or a 503 (its thread is abandoned) before its code starts. Users of a seed start the same hooks. The wait has no
    // limit of its own, and a hook that fails ends it too
    await server.hooks.settled()
    return users
}

beforeEach(async () => {
    // A test before can have moved the clock of the server past the end of these sessions
    boss = await clients.signInAgain(boss)
    member = await clients.signInAgain(member)
    await request('core/probe/reset', {})
    asked.length = 0
    replies.length = 0
})
afterEach(async ({ task }) => {
    release()
    // A test that failed in the middle has work left, and the next tests must not fail with it
    await settleJobs(server, { expected: () => task.result?.state === 'fail' })
})

interface Start {
    subject: string
    body?: string
    mode?: string
    users?: string[]
    /** Default: all of `users`. */
    readers?: string[]
    preview?: boolean
}

/** Makes a part with its request, in one transaction of `widgets`. */
async function start(given: Start, to = server) {
    const { subject, body, mode, users = [boss.id], readers = users, preview } = given
    const id = newId()
    const part = { id, title: subject, body, mode }
    const asks = [{ recordId: id, users, preview }]
    expect(await request('widgets/make', { part, readers, asks }, to)).toBe('made')
    return id
}

const ask = (...asks: { recordId: string; users: string[]; preview?: boolean }[]) =>
    request('widgets/make', { asks })

interface Told {
    collection: string
    role: string
    result: ClassifyResult
    preview: boolean
}
/** What `onResult` got for one user, one for each of its runs. */
const toldOf = (id: string, user = boss.id, to = server): Promise<Told[]> =>
    request(`widgets/results/${id}/${user}`, undefined, to)
const requestsOf = (id: string, to = server): Promise<Row[]> =>
    request(`core/probe/rows/classifier_requests/${id}`, undefined, to)
const savedOf = (id: string): Promise<Row[]> => request(`core/probe/rows/classifications/${id}`)

/** How many classifications of the last day count for the limit of a person. */
async function turnsOf(user: string, to = server) {
    const all: { key: string; value: object }[] = await request('core/probe/kv', undefined, to)
    const turns = all.find(({ key }) => key === `classifier-person:${user}`)
    return Object.keys(turns?.value ?? {}).length
}

/** Runs the job of the first step. */
const runStep = (app: string, recordId: string, requests: string[]) => {
    const payload = {
        app,
        collection: `${app}/parts`,
        recordId,
        requests,
        firstOptions: {},
        ...FIRST_STEP,
        step: 0,
    }
    return request('core/probe/enqueue', { name: 'classifier-step', payload })
}

/**
 * Runs the jobs until no user waits for a result of the record, and no job is left that would work in a later test.
 * `expected` is the error that the test makes in a job.
 */
async function finish(id: string, expected?: string, to = server) {
    await withLog(to, () => settleJobs(to, { expected, delayed: 'classifier-step' }))
    if ((await requestsOf(id, to)).length === 0) return
    throw new Error(`the classification has no end\n${logOf(logs).slice(-4_000)}`)
}

/** The one result of the one user. */
async function classify(given: Start, to = server) {
    const id = await start(given, to)
    await finish(id, undefined, to)
    const told = await toldOf(id, given.users?.[0], to)
    expect(told).toHaveLength(1)
    return told[0].result
}
async function classifyToNothing(given: Start) {
    const id = await start(given)
    await finish(id)
    for (const user of given.users ?? [boss.id]) expect(await toldOf(id, user)).toEqual([])
    expect(await savedOf(id)).toEqual([])
}

const save = (name: string, value: number | string) =>
    insert(boss, 'core/settings', { id: newId(), app: 'core', name: `classifier.${name}`, value })
const usage = () => rows(boss, 'core/classifier_usage')
const costOf = (saved: Row[]) => saved.reduce((sum, row) => sum + Number(row.cost_usd), 0)
const stages = () => asked.map(({ stage }) => stage)
/** A new session of the owner: a test can move the clock of the server past the end of the old one. */
const freshBoss = async () => {
    boss = await clients.signInAgain(boss)
    return boss
}
const verify = async (to?: SignedInClient) =>
    (to ?? (await freshBoss())).connection.call('core.classifierVerify', null)
const status = async (to?: SignedInClient) =>
    (to ?? (await freshBoss())).connection.call('core.classifierStatus', null)

const SURE = 'A thing [jev:Junk]'
const UNSURE = 'A thing [jev:Reply] [conf:0.4]'
/** The error of the job when `onResult` of the test throws. */
const RESULT_FAILS = 'onResult of widgets failed'

function answerOf(choice: 'L0' | 'L1', confidence: number) {
    const probabilities = { L0: 0, L1: 0, [choice]: 1 }
    return { answers: { label: { choice, confidence, probabilities } }, usage: { cost: 0.00001 } }
}

describe('a classification', () => {
    test('that is sure uses one request, and its cost is counted', async () => {
        const id = await start({ subject: SURE, body: 'The text' })
        await finish(id)
        const result = {
            label: 'Junk',
            option: labels[1],
            confidence: 0.95,
            probabilities: { Reply: 0, Junk: 1 },
            argmaxMismatch: false,
            model: 'fake-jev',
            stage: 'metadata',
            costUsd: 0.00001,
            error: null,
        }
        expect(await toldOf(id)).toEqual([
            { collection: 'widgets/parts', role: 'owner', result, preview: false },
        ])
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
        expect(asked[1].text).toContain(`${PRIVATE} of full`)
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })

    test('with no body ends after the first request', async () => {
        const done = await classify({ subject: UNSURE })
        expect(done).toMatchObject({ label: 'Reply', stage: 'metadata', error: null })
        expect(asked).toHaveLength(1)
    })

    test('asks for the body before an automatic action only with `needsFull`', async () => {
        const users = [await newUser()]
        const given = { subject: 'A thing [jev:Junk] [conf:0.8]', body: 'The text', users }
        expect(await classify(given)).toMatchObject({ stage: 'metadata' })
        await setOptions(users[0], { needsFull: true })
        expect(await classify(given)).toMatchObject({ stage: 'full' })
        // This option has no automatic action
        const other = { ...given, subject: 'A thing [jev:Reply] [conf:0.8]' }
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

    test('on a server that may not reach the provider has no cost and no repeat', async () => {
        const { id: owner } = await others.noAddress.signIn({ role: 'owner' })
        const done = await classify({ subject: SURE, users: [owner] }, others.noAddress)
        expect(done).toEqual({ error: 'unavailable', costUsd: 0 })
        const texts = ['may not reach the provider', 'egress_refused']
        expect(linesOf(join(app.dir, '../noAddress'), ...texts)).toHaveLength(1)
        expect(asked).toEqual([])
    })
})

describe('the users of one record', () => {
    test('with the same labels and texts share one request', async () => {
        const users = await newUsers(3)
        const id = await start({ subject: SURE, users })
        await finish(id)
        expect(asked).toHaveLength(1)
        expect(await usage()).toMatchObject([{ calls: 1 }])
        const saved = await savedOf(id)
        expect(new Set(saved.map(({ user }) => user))).toEqual(new Set(users))
        expect(saved).toHaveLength(3)
        for (const row of saved) expect(row).toMatchObject({ label_name: 'Junk', error: null })
        // The sum of the rows is the real cost
        expect(costOf(saved)).toBeCloseTo(0.00001, 12)
        const [{ cost_usd }] = await usage()
        expect(cost_usd).toBeCloseTo(0.00001, 12)
        for (const user of users) expect(await toldOf(id, user)).toHaveLength(1)
        expect(await request(`widgets/evidence/${id}`)).toBe(1)
    })

    test('can be 50, with one request and a result for each one', async () => {
        const users = await newUsers(50)
        const id = await start({ subject: SURE, users })
        await finish(id)
        // A transaction that takes too long would make the job ask again
        expect(asked).toHaveLength(1)
        const saved = await savedOf(id)
        expect(new Set(saved.map(({ user }) => user))).toEqual(new Set(users))
        expect(costOf(saved)).toBeCloseTo(0.00001, 12)
    })

    test('can have a text of their own each, also when they are too many for one transaction', async () => {
        const users = await newUsers(USERS_AT_ONCE + 2)
        const id = await start({ subject: SURE, mode: 'own texts', users })
        await finish(id)
        expect(asked).toHaveLength(users.length)
        const saved = await savedOf(id)
        expect(new Set(saved.map(({ user }) => user))).toEqual(new Set(users))
        for (const row of saved) expect(row).toMatchObject({ label_name: 'Junk', error: null })
        expect(costOf(saved)).toBeCloseTo(users.length * 0.00001, 9)
    })

    test('share it too when the package makes a group for each one', async () => {
        const users = await newUsers(3)
        const id = await start({ subject: UNSURE, body: '[jev:Junk]', mode: 'no groups', users })
        await finish(id)
        expect(stages()).toEqual(['metadata_only', 'full'])
        const saved = await savedOf(id)
        expect(saved).toHaveLength(3)
        expect(costOf(saved)).toBeCloseTo(0.00002, 12)
    })

    test('with two sets of labels have two requests', async () => {
        const users = await newUsers(4)
        const own = OPTIONS.map(option => ({ ...option, assignWhen: 'Another condition' }))
        await makeLabels(own, users[0])
        await makeLabels(own, users[1])
        const id = await start({ subject: SURE, users })
        await finish(id)
        expect(asked).toHaveLength(2)
        expect(new Set(asked.map(({ text }) => text)).size).toBe(2)
        expect(await savedOf(id)).toHaveLength(4)
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })

    test('with own rows of the same labels share one, and each gets the own row', async () => {
        const users = await newUsers(2)
        const own = await makeLabels(OPTIONS, users[0])
        const id = await start({ subject: SURE, users })
        await finish(id)
        expect(asked).toHaveLength(1)
        expect(await toldOf(id, users[0])).toMatchObject([{ result: { option: own[1] } }])
        expect(await toldOf(id, users[1])).toMatchObject([{ result: { option: labels[1] } }])
    })

    test('with other texts have a request each', async () => {
        const users = await newUsers(2)
        const id = await start({ subject: SURE, mode: 'own texts', users })
        await finish(id)
        expect(asked).toHaveLength(2)
        for (const user of users) {
            expect(asked.filter(({ text }) => text.includes(user))).toHaveLength(1)
        }
        expect(await savedOf(id)).toHaveLength(2)
    })

    test('who may not read it get nothing', async () => {
        const [reader, other] = await newUsers(2)
        const id = await start({ subject: SURE, users: [reader, other], readers: [reader] })
        await finish(id)
        expect(await toldOf(id, reader)).toHaveLength(1)
        expect(await toldOf(id, other)).toEqual([])
        expect(await savedOf(id)).toMatchObject([{ user: reader }])
    })

    test('go on for the others when one loses the access between two steps', async () => {
        const [stays, leaves] = await newUsers(2)
        holdRequests()
        const id = await start({ subject: UNSURE, body: '[jev:Junk]', users: [stays, leaves] })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await request('widgets/take-access', { part: id, user: leaves })
        release()
        await finish(id)
        expect(stages()).toEqual(['metadata_only', 'full'])
        expect(await toldOf(id, leaves)).toEqual([])
        const saved = await savedOf(id)
        expect(saved).toMatchObject([{ user: stays, stage: 'full', label_name: 'Junk' }])
        expect(costOf(saved)).toBeCloseTo(0.00002, 12)
    })

    test('count once each, and a call has 1 to 50 of them', async () => {
        const users = [boss.id, boss.id]
        const id = await start({ subject: SURE, users })
        expect(await requestsOf(id)).toHaveLength(1)
        await finish(id)
        expect(await toldOf(id)).toHaveLength(1)
        expect(await ask({ recordId: id, users: [] })).toBe(
            'classifier: widgets asks for 0 users, not 1 to 50'
        )
        const many = Array.from({ length: 51 }, () => newId())
        expect(await ask({ recordId: id, users: many })).toBe(
            'classifier: widgets asks for 51 users, not 1 to 50'
        )
    })

    test('do not stop each other when `onResult` fails for one', async () => {
        const users = [boss.id, member.id]
        const id = await start({ subject: SURE, mode: 'result throws for an owner', users })
        await finish(id, RESULT_FAILS)
        expect(await toldOf(id, member.id)).toHaveLength(1)
        expect(await toldOf(id, boss.id)).toHaveLength(5)
        expect(await savedOf(id)).toHaveLength(2)
    })
})

describe('the labels', () => {
    const own = ['Mine', 'Yours'].map(name => ({ name, assignWhen: name, autoAction: false }))
    const subject = 'A thing [jev:Mine]'

    test('are those of the user, else those of the organization', async () => {
        const users = [await newUser('admin')]
        await classify({ subject: SURE, users })
        expect(asked[0].options).toEqual(['Reply', 'Junk'])
        const made = await makeLabels(own, users[0])
        expect(await classify({ subject, users })).toMatchObject({ label: 'Mine', option: made[0] })
        expect(asked[1].options).toEqual(['Mine', 'Yours'])
        // Not those of another person
        await classify({ subject: SURE })
        expect(asked[2].options).toEqual(['Reply', 'Junk'])
    })

    test('are those that the source chooses', async () => {
        const users = await newUsers(1)
        await setOptions(users[0], { labels: 'personal' })
        await classifyToNothing({ subject: SURE, users })
        await makeLabels(own, users[0])
        await setOptions(users[0], { labels: 'org' })
        await classify({ subject: SURE, users })
        expect(asked.map(({ options }) => options)).toEqual([['Reply', 'Junk']])
    })

    test('that are too large make no request', async () => {
        const users = await newUsers(1)
        const large = Array.from({ length: 12 }, (_, index) => ({
            name: `x${index}`,
            // The limit of a request is in bytes, and this character has three
            assignWhen: '€'.repeat(2_000),
            autoAction: false,
        }))
        await makeLabels(large, users[0])
        expect(await classify({ subject, users })).toEqual({
            error: 'payload_too_large',
            costUsd: 0,
        })
        expect(asked).toEqual([])
    })

    test('need two at least, else there is no request and no result', async () => {
        const users = await newUsers(1)
        await makeLabels(own.slice(0, 1), users[0])
        await classifyToNothing({ subject, users })
        expect(asked).toEqual([])
    })
})

describe('a request that fails', () => {
    test('is repeated one time', async () => {
        replies.push({ status: 503, headers: { 'Retry-After': '3' } })
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk', error: null })
        expect(asked).toHaveLength(2)
    })

    test('two times ends the classification', async () => {
        replies.push({ status: 429 }, { status: 500 })
        expect(await classify({ subject: SURE })).toMatchObject({ error: 'provider_unavailable' })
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
        holdRequests()
        const id = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        provider.closeAllConnections()
        release()
        await finish(id)
        const [{ result }] = await toldOf(id)
        expect(result).toMatchObject({ label: 'Junk', error: null })
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 2 })
        expect(row.cost_usd).toBeCloseTo(result.costUsd, 12)
        expect(result.costUsd).toBeGreaterThan(0.00001)
    })

    test('with an answer that takes too long is ended before the job ends', async () => {
        holdRequests()
        const id = await start({ subject: SURE })
        // The job of the end has the number 1, and that of the second request 2
        await untilPasses(async () => expect(await requestsOf(id)).toMatchObject([{ step: 2 }]))
        release()
        await finish(id)
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Junk' } }])
        // The first run of the job went to its end: a second run would ask again
        expect(asked).toHaveLength(2)
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })
})

describe('a job that runs again', () => {
    /** The error of a job when a hook of the test throws. */
    const NO_WRITE = 'the server could not do this write'

    test('to save its results makes no new request', async () => {
        await setKv('no save', true)
        const users = [boss.id, member.id]
        const id = await start({ subject: SURE, users })
        // Not `settleJobs`: the job must still have tries
        await server.jobs.idle()
        expect(await savedOf(id)).toEqual([])
        await setKv('no save', null)
        await finish(id, NO_WRITE)
        for (const user of users) {
            expect(await toldOf(id, user)).toMatchObject([{ result: { label: 'Junk' } }])
        }
        expect(asked).toHaveLength(1)
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 1 })
        expect(row.cost_usd).toBeCloseTo(0.00001, 12)
    })

    test('late saves nothing for a user who was removed in that time', async () => {
        await setKv('no save', true)
        const leaver = await newUser()
        const id = await start({ subject: SURE, users: [boss.id, leaver] })
        // Not `settleJobs`: the job must still have tries
        await server.jobs.idle()
        expect(asked).toHaveLength(1)
        const answer = await boss.fetch(`/api/auth/admin/users/${leaver}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        expect(answer.status).toBe(200)
        await setKv('no save', null)
        // It also waits until no request is left
        await finish(id, NO_WRITE)
        expect(await savedOf(id)).toMatchObject([{ user: boss.id, label_name: 'Junk' }])
        expect(await toldOf(id, leaver)).toEqual([])
    })

    test('with other groups counts each person one time', async () => {
        await setKv('no cost', true)
        const users = await newUsers(2)
        const id = await start({ subject: SURE, users })
        // Not `settleJobs`: the job must still have tries
        await server.jobs.idle()
        expect(asked).toHaveLength(1)
        const own = OPTIONS.map(option => ({ ...option, assignWhen: 'Another condition' }))
        await makeLabels(own, users[0])
        await setKv('no cost', null)
        await finish(id, NO_WRITE)
        expect(asked).toHaveLength(3)
        for (const user of users) expect(await turnsOf(user)).toBe(1)
    })

    test('that never came to its end gives an error one day later', async () => {
        await setKv('no save', true)
        const users = [boss.id, member.id]
        const id = await start({ subject: SURE, users })
        // It uses all the tries
        await settleJobs(server, { expected: NO_WRITE })
        await setKv('no save', null)
        await server.clock.advance(HOUR)
        await settleJobs(server)
        // No job of it is left
        expect(await requestsOf(id)).toHaveLength(2)
        await server.clock.advance(2 * DAY)
        await finish(id)
        for (const user of users) {
            expect(await toldOf(id, user)).toMatchObject([
                { result: { error: 'interrupted', costUsd: 0 } },
            ])
        }
        expect(await savedOf(id)).toHaveLength(2)
        expect(asked).toHaveLength(1)
    })

    test('before its request was written down asks again, and each request is counted', async () => {
        await setKv('no cost', true)
        const id = await start({ subject: SURE })
        // Not `settleJobs`: the job must still have tries
        await server.jobs.idle()
        expect(asked).toHaveLength(1)
        expect(await savedOf(id)).toEqual([])
        await setKv('no cost', null)
        await finish(id, NO_WRITE)
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Junk', costUsd: 0.00001 } }])
        expect(asked).toHaveLength(2)
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 2 })
        // The first one keeps its estimate
        expect(row.cost_usd).toBeGreaterThan(0.00001)
        // The person had one classification
        expect(await turnsOf(boss.id)).toBe(1)
    })

    test('after its end does nothing', async () => {
        const users = [boss.id, member.id]
        replies.push({ status: 503, headers: { 'Retry-After': '10' } })
        const id = await start({ subject: SURE, users })
        await settleJobs(server)
        const requests = (await requestsOf(id)).map(row => String(row.id))
        const again = () => runStep('widgets', id, requests)
        await again()
        await finish(id)
        await again()
        await settleJobs(server)
        expect(asked).toHaveLength(2)
        for (const user of users) expect(await toldOf(id, user)).toHaveLength(1)
        expect(await usage()).toMatchObject([{ calls: 2 }])
    })

    test('for `onResult` gives it the same result, with no new request', async () => {
        const id = await start({ subject: SURE, mode: 'result throws one time' })
        await finish(id, RESULT_FAILS)
        const [first, second, ...more] = await toldOf(id)
        expect(second).toEqual(first)
        expect(more).toEqual([])
        expect(asked).toHaveLength(1)
        expect(await usage()).toMatchObject([{ calls: 1 }])
        expect(await savedOf(id)).toMatchObject([{ label_name: 'Junk', error: null }])
    })

    test('for `onResult` still gives the real result after a preview took its row', async () => {
        const id = await start({ subject: SURE, mode: 'archives after a throw' })
        // Not `finish`: the next try must wait until the preview has its result
        await server.jobs.idle()
        expect(await toldOf(id)).toMatchObject([{ preview: false }])
        await ask({ recordId: id, users: [boss.id], preview: true })
        await server.jobs.idle()
        expect(await savedOf(id)).toMatchObject([{ preview: true }])
        await finish(id, RESULT_FAILS)
        expect(await toldOf(id)).toMatchObject([
            { preview: false },
            { preview: true },
            { preview: false },
        ])
        // The name of the action is not of the row of the preview
        expect(await savedOf(id)).toMatchObject([{ preview: true, applied_action: null }])
    })

    test('for `onResult` drops a real result that a newer one replaced, also after a preview', async () => {
        const id = await start({ subject: SURE, mode: 'result throws one time' })
        // Not `finish`: the next try of the first result must wait until the other two have theirs
        await server.jobs.idle()
        await ask({ recordId: id, users: [boss.id] })
        await server.jobs.idle()
        await ask({ recordId: id, users: [boss.id], preview: true })
        await server.jobs.idle()
        const order = [{ preview: false }, { preview: false }, { preview: true }]
        expect(await toldOf(id)).toMatchObject(order)
        expect(await savedOf(id)).toMatchObject([{ preview: true }])
        await finish(id, RESULT_FAILS)
        const told = await toldOf(id)
        expect(told).toMatchObject(order)
        expect(told).toHaveLength(order.length)
    })
})

describe('a function of the package', () => {
    const text = 'a function of a package failed'
    const lastText = 'a function of a package failed at each try'

    test.each([
        ['throws', ['TypeError', 'bad_part']],
        ['wrong form', []],
        ['another user', []],
        ['two groups of one user', []],
    ])('that %s at each of five tries gives an error', async (mode, kinds) => {
        const before = linesOf(logs, text).length
        const ends = linesOf(logs, lastText).length
        const id = await start({ subject: `${SURE} a-title-of-evidence`, mode })
        await finish(id)
        expect(await toldOf(id)).toMatchObject([
            { result: { error: 'package_failed', costUsd: 0 } },
        ])
        expect(await request(`widgets/evidence/${id}`)).toBe(5)
        expect(asked).toEqual([])
        expect(linesOf(logs, text)).toHaveLength(before + 5)
        expect(linesOf(logs, lastText)).toHaveLength(ends + 1)
        expect(linesOf(logs, lastText, 'widgets', 'evidence', ...kinds)).not.toEqual([])
        expect(logOf(logs)).not.toContain('a-title-of')
    })

    test.each(['throws', 'hangs'])('that %s one time is called again', async what => {
        const id = await start({ subject: SURE, mode: `${what} one time` })
        await finish(id)
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Junk', error: null } }])
        expect(await request(`widgets/evidence/${id}`)).toBe(2)
        expect(asked).toHaveLength(1)
        if (what === 'hangs') expect(linesOf(logs, text, 'TimeoutError')).not.toEqual([])
    })

    test('that throws one time in the second stage is called again', async () => {
        const mode = 'throws one time in full'
        const done = await classify({ subject: UNSURE, body: '[jev:Junk]', mode })
        expect(done).toMatchObject({ label: 'Junk', stage: 'full', error: null })
        expect(stages()).toEqual(['metadata_only', 'full'])
    })

    test('that throws at each try of the second stage keeps the first answer', async () => {
        const id = await start({ subject: UNSURE, body: 'The text', mode: 'throws in full' })
        await finish(id)
        expect(await toldOf(id)).toMatchObject([
            { result: { label: 'Reply', stage: 'metadata', error: null } },
        ])
        expect(await request(`widgets/evidence/${id}`)).toBe(6)
        expect(asked).toHaveLength(1)
    })

    test('for the options that throws for one user does not stop the others', async () => {
        const [fails, works] = await newUsers(2)
        await setOptions(fails, { fails: true })
        const id = await start({ subject: SURE, users: [fails, works] })
        // The next try of the options is a step with a delay, and this does not wait for it
        await settleJobs(server)
        expect(await toldOf(id, works)).toMatchObject([{ result: { label: 'Junk' } }])
        expect(await requestsOf(id)).toMatchObject([{ user: fails }])
        // It works at the next try
        await setOptions(fails, null)
        await finish(id)
        expect(await toldOf(id, fails)).toMatchObject([{ result: { label: 'Junk' } }])
        expect(await toldOf(id, works)).toHaveLength(1)
    })

    test.each([
        ['with the same names', 'Reply', OPTIONS],
        ['with other names', 'Mine', [{ ...OPTIONS[0], name: 'Mine' }, OPTIONS[1]]],
    ])('that fails leaves the first answer from the labels that it chose, for a user with own labels %s', async (_which, _name, own) => {
        const users = await newUsers(1)
        await makeLabels(own, users[0])
        await setOptions(users[0], { labels: 'org' })
        holdRequests()
        const id = await start({ subject: UNSURE, body: 'The text', users })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await setOptions(users[0], { fails: true })
        release()
        await finish(id)
        expect(await toldOf(id, users[0])).toMatchObject([
            { result: { error: null, label: 'Reply', stage: 'metadata', option: labels[0] } },
        ])
    })

    test('that never gives its thread back ends in an error too', async () => {
        const done = await classify({ subject: SURE, mode: 'spins' })
        expect(done).toEqual({ error: 'interrupted', costUsd: 0 })
        expect(asked).toEqual([])
    })

    test('for the options that throws gives an error', async () => {
        const users = await newUsers(1)
        await setOptions(users[0], { fails: true })
        expect(await classify({ subject: SURE, users })).toEqual({
            error: 'package_failed',
            costUsd: 0,
        })
        expect(linesOf(logs, lastText, 'widgets', 'options')).not.toEqual([])
    })

    test('for the result uses the runs of the job, and the saved result stays', async () => {
        const line = 'a package could not use a result'
        const before = linesOf(logs, line).length
        const id = await start({ subject: `${SURE} a-title-of-result`, mode: 'result throws' })
        await finish(id, RESULT_FAILS)
        expect(await toldOf(id)).toHaveLength(5)
        expect(linesOf(logs, line)).toHaveLength(before + 1)
        expect(linesOf(logs, line, 'widgets', 'TypeError', 'bad_part')).not.toEqual([])
        expect(logOf(logs)).not.toContain('a-title-of')
        expect(await savedOf(id)).toMatchObject([{ label_name: 'Junk', error: null }])
        expect(asked).toHaveLength(1)
    })

    test('for the result that never ends runs again', async () => {
        const id = await start({ subject: SURE, mode: 'result hangs one time' })
        await finish(id, RESULT_FAILS)
        expect(await toldOf(id)).toHaveLength(2)
        expect(linesOf(logs, 'onResult of widgets failed', 'TimeoutError')).not.toEqual([])
    })

    test('that is not there any more ends the request with an error', async () => {
        const record_id = newId()
        const row = { id: newId(), app: 'gadgets', collection: 'gadgets/parts', record_id }
        await request('core/probe/add-request', [{ ...row, user: boss.id, created: Date.now() }])
        await runStep(row.app, record_id, [row.id])
        await settleJobs(server)
        expect(await requestsOf(record_id)).toEqual([])
        expect(await savedOf(record_id)).toMatchObject([
            { app: 'gadgets', error: 'package_gone', label_name: null, cost_usd: 0 },
        ])
        expect(linesOf(logs, 'the package of a classification is gone', 'gadgets')).toHaveLength(1)
        expect(asked).toEqual([])
    })
})

describe('a record or a user', () => {
    test('that is gone before the first step makes no request and no result', async () => {
        const id = newId()
        await ask({ recordId: id, users: [boss.id] })
        await finish(id)
        expect(await savedOf(id)).toEqual([])
        expect(asked).toEqual([])
        expect(await usage()).toEqual([])
    })

    test.each([
        ['the record is deleted', (id: string) => request('widgets/delete-part', { id })],
        [
            'the user loses the access',
            (part: string) => request('widgets/take-access', { part, user: boss.id }),
        ],
    ])('makes no second request when %s between two steps', async (_what, change) => {
        holdRequests()
        const id = await start({ subject: UNSURE, body: 'The text' })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await change(id)
        release()
        await finish(id)
        expect(stages()).toEqual(['metadata_only'])
        expect(await toldOf(id)).toEqual([])
        expect(await savedOf(id)).toEqual([])
        // The first request had its cost
        expect(await usage()).toMatchObject([{ calls: 1 }])
    })

    test('who is a guest gets no classification', async () => {
        await classifyToNothing({ subject: SURE, users: [await newUser('guest')] })
        expect(asked).toEqual([])
    })

    test('who is a demo user gets no classification, and no text of theirs is sent', async () => {
        const visitor = await newUser()
        // Only a seed or a package makes a demo user, and this server has none
        const [path = ''] = globSync(join(logs, '**/db/data.sqlite'))
        const database = new DatabaseSync(path)
        try {
            database.exec('PRAGMA busy_timeout = 10000')
            database
                .prepare('UPDATE users SET demo_package = ? WHERE id = ?')
                .run('widgets', visitor)
        } finally {
            database.close()
        }
        await classifyToNothing({ subject: SURE, users: [visitor] })
        expect(asked).toEqual([])
        expect(await usage()).toEqual([])
        expect(await turnsOf(visitor)).toBe(0)

        // The others of the record still get theirs
        const id = await start({ subject: SURE, users: [visitor, boss.id] })
        await finish(id)
        expect(await toldOf(id, visitor)).toEqual([])
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Junk' } }])
        expect(asked).toHaveLength(1)
    })
})

describe('the requests of a package', () => {
    test.each([
        'a before hook',
        'a beforeCommit hook',
        'an after hook',
        'a job',
    ])('can come from %s', async place => {
        const part = newId()
        const given = { part: { id: part, title: SURE }, readers: [boss.id], asks: [] }
        expect(await request('widgets/make', given)).toBe('made')
        const asks = [{ part, user: boss.id, place }]
        expect(await request('widgets/ask-from', { asks })).toBe('made')
        await finish(part)
        expect(await toldOf(part)).toMatchObject([{ result: { label: 'Junk' } }])
    })

    test('of a hook are undone with the write', async () => {
        const part = newId()
        const asks = [{ part, user: boss.id, place: 'a before hook' }]
        expect(await request('widgets/ask-from', { asks, undo: true })).toBe('undone')
        await settleJobs(server)
        expect(await requestsOf(part)).toEqual([])
        expect(await request(`widgets/evidence/${part}`)).toBe(0)
    })

    test('name a collection of the package', async () => {
        const asks = [{ collection: 'gadgets/parts', recordId: newId(), users: [boss.id] }]
        expect(await request('widgets/make', { asks })).toBe(
            'classifier: widgets asks for a record of gadgets/parts, which is not its collection'
        )
    })

    test('for one record and user at one time make one job', async () => {
        holdRequests()
        const id = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        const again = { recordId: id, users: [boss.id] }
        await Promise.all([ask(again), ask(again, again), ask(again)])
        release()
        await finish(id)
        expect(await toldOf(id)).toHaveLength(1)
        expect(asked).toHaveLength(1)
        // The next one after the end starts again
        await ask(again)
        await finish(id)
        expect(await toldOf(id)).toHaveLength(2)
        expect(asked).toHaveLength(2)
        expect(await savedOf(id)).toHaveLength(1)
    })

    test('that overlap ask for nobody twice', async () => {
        const readers = await newUsers(3)
        const [first, both, second] = readers
        holdRequests()
        const id = await start({ subject: SURE, users: [first, both], readers })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await ask({ recordId: id, users: [both, second] })
        expect(await requestsOf(id)).toHaveLength(3)
        release()
        await finish(id)
        for (const user of readers) expect(await toldOf(id, user)).toHaveLength(1)
        expect(await savedOf(id)).toHaveLength(3)
        // The second one only for the user who did not wait
        expect(asked).toHaveLength(2)
    })

    test('keep a real request when a preview of it waits', async () => {
        holdRequests()
        const id = await start({ subject: SURE, preview: true })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await ask({ recordId: id, users: [boss.id] })
        await ask({ recordId: id, users: [boss.id], preview: true })
        release()
        await finish(id)
        expect(await toldOf(id)).toMatchObject([{ preview: false }])
        expect(await savedOf(id)).toMatchObject([{ preview: false }])
    })

    test('start their job with the commit, and not before it', async () => {
        const id = newId()
        const asks = [{ recordId: id, users: [boss.id] }]
        const given = { part: { id, title: SURE }, readers: [boss.id], asks, spinMs: 300 }
        expect(await request('widgets/make', given)).toBe('made')
        await finish(id)
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Junk' } }])
    })

    test('that are undone start nothing', async () => {
        const id = newId()
        const asks = [{ recordId: id, users: [boss.id] }]
        const part = { id, title: SURE }
        const given = { part, readers: [boss.id], asks, undo: true }
        expect(await request('widgets/make', given)).toBe('undone')
        await settleJobs(server)
        expect(await requestsOf(id)).toEqual([])
        expect(await toldOf(id)).toEqual([])
        expect(asked).toEqual([])
    })

    test('replace one that waits for more than a day', async () => {
        holdRequests()
        const id = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        const [old] = await requestsOf(id)
        const now = await server.clock.advance(0)
        await request('core/probe/age-request', { id: old.id, created: now - DAY - 1 })
        await ask({ recordId: id, users: [boss.id] })
        const [other] = await requestsOf(id)
        expect(other.id).not.toBe(old.id)
        release()
        await finish(id)
        // The job of the old one saves nothing
        expect(await toldOf(id)).toHaveLength(1)
    })

    test('need a source', async () => {
        const asks = [{ app: 'gadgets', recordId: newId(), users: [boss.id] }]
        expect(await request('widgets/make', { asks })).toBe('classifier: gadgets gave no source')
    })

    test('are not for a client', async () => {
        holdRequests()
        const id = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        const row = { app: 'widgets', collection: 'widgets/parts', record_id: newId() }
        for (const client of [boss, member]) {
            expect(await rows(client, 'core/classifier_requests')).toEqual([])
            const own = { id: newId(), ...row, user: client.id, created: 0 }
            await expect(insert(client, 'core/classifier_requests', own)).rejects.toMatchObject(
                denied
            )
        }
        release()
        await finish(id)
        expect(asked).toHaveLength(1)
    })
})

describe('the daily job for requests that no job ends', () => {
    /** A request with no job, such as after the last run of its job failed. */
    const lost = (created: number, given: { app?: string; user?: string } = {}) => {
        const { app: owner = 'widgets', user = boss.id } = given
        const collection = `${owner}/parts`
        return { id: newId(), app: owner, collection, record_id: newId(), user, created }
    }

    test('gives an error for each one of more than a day, in more than one job', async () => {
        const line = 'classifications had no end'
        const before = linesOf(logs, line).length
        const failures = () => linesOf(logs, 'old classifications could not be ended')
        let known = failures().length
        const now = await server.clock.advance(0)
        // A job ends 20 of them
        const old = Array.from({ length: 21 }, () => lost(now - HOUR))
        const ofNoPackage = lost(now - HOUR, { app: 'gadgets' })
        const ofGuest = lost(now - HOUR, { user: await newUser('guest') })
        const young = lost(now + DAY - HOUR)
        const all = [...old, ofNoPackage, ofGuest, young]
        await request('core/probe/add-request', all)
        await server.clock.advance(DAY)
        await settleJobs(server)
        // A busy machine can fail the end of one record. The job writes that to its log only, and the next day tries it again
        for (let runs = 1; failures().length > known; runs++) {
            const added = failures().slice(known)
            expect(added.filter(text => !isLimitOfTime(text))).toEqual([])
            expect(runs, added.join('\n')).toBeLessThan(10)
            known += added.length
            const job = { name: 'classifier-lost-requests', payload: {} }
            await request('core/probe/enqueue', job)
            await settleJobs(server)
        }

        const records = all.map(({ record_id }) => record_id)
        const rowsOf = (name: string): Promise<Row[]> =>
            request('core/probe/rows', { name, records })
        expect(await rowsOf('classifier_requests')).toMatchObject([{ id: young.id }])
        const errorOf = new Map(
            (await rowsOf('classifications')).map(({ record_id, error }) => [record_id, error])
        )
        const oldRecords = old.map(({ record_id }) => record_id)
        expect(oldRecords.map(id => errorOf.get(id))).toEqual(oldRecords.map(() => 'interrupted'))
        // One call for all: each call loads the server code, which takes 0.5 s on a busy machine
        const told: Told[][] = await request(`widgets/results-of-many/${boss.id}`, oldRecords)
        expect(told).toMatchObject(oldRecords.map(() => [{ result: { error: 'interrupted' } }]))
        expect(errorOf.get(ofNoPackage.record_id)).toBe('package_gone')
        expect(errorOf.has(ofGuest.record_id)).toBe(false)
        // One line for each job that ended some
        expect(linesOf(logs, line).length).toBeGreaterThanOrEqual(before + 2)
        expect(asked).toEqual([])
    })
})

describe('the limits of a person', () => {
    const fill = async (user: string, count: number, age: number) => {
        const now = await server.clock.advance(0)
        const turns = Array.from({ length: count }, (_, turn) => [`request ${turn}`, now - age])
        await setKv(`classifier-person:${user}`, Object.fromEntries(turns))
    }

    test.each([
        ['200 in an hour', 199, 0],
        ['1,000 in a day', 999, 2 * HOUR],
    ])('are %s', async (_limit, before, age) => {
        await fill(boss.id, before, age)
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
        // Another person has an own count
        const id = await start({ subject: SURE, users: [boss.id, member.id] })
        await finish(id)
        const told = await toldOf(id)
        expect(told.map(({ result }) => result)).toEqual([{ error: 'too_many', costUsd: 0 }])
        expect(await toldOf(id, member.id)).toMatchObject([{ result: { label: 'Junk' } }])
        expect(asked).toHaveLength(2)
        await server.clock.advance(DAY)
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
    })

    test('are not used by a request that the budget refuses', async () => {
        await fill(boss.id, 199, 0)
        const setting = newId()
        const row = { id: setting, app: 'core', name: 'classifier.monthly_budget_usd', value: 0 }
        await insert(boss, 'core/settings', row)
        for (let count = 0; count < 2; count++) {
            expect(await classify({ subject: SURE })).toMatchObject({ error: 'budget_exceeded' })
        }
        await update(boss, 'core/settings', setting, { value: 5 })
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
        expect(await classify({ subject: SURE })).toMatchObject({ error: 'too_many' })
    })

    test('are not used by a request that was never sent', async () => {
        const { id: owner } = await others.noAddress.signIn({ role: 'owner' })
        const given = { subject: SURE, users: [owner] }
        expect(await classify(given, others.noAddress)).toMatchObject({ error: 'unavailable' })
        expect(await turnsOf(owner, others.noAddress)).toBe(0)
    })

    test('hold for jobs that run at one time', async () => {
        await fill(boss.id, 197, 0)
        const ids = await Promise.all(Array.from({ length: 10 }, () => start({ subject: SURE })))
        await settleJobs(server)
        const told = (await Promise.all(ids.map(id => toldOf(id)))).flat()
        expect(told.filter(({ result }) => result.error === null)).toHaveLength(3)
        expect(told.filter(({ result }) => result.error === 'too_many')).toHaveLength(7)
        expect(asked).toHaveLength(3)
    })

    test('leave one user out, and the others are served', async () => {
        const users = await newUsers(3)
        await fill(users[1], 200, 0)
        const id = await start({ subject: SURE, users })
        await finish(id)
        expect(asked).toHaveLength(1)
        expect(await toldOf(id, users[1])).toMatchObject([
            { result: { error: 'too_many', costUsd: 0 } },
        ])
        for (const user of [users[0], users[2]]) {
            expect(await toldOf(id, user)).toMatchObject([{ result: { label: 'Junk' } }])
        }
        const saved = await savedOf(id)
        expect(saved.filter(({ error }) => error === 'too_many')).toHaveLength(1)
        expect(costOf(saved)).toBeCloseTo(0.00001, 12)
    })

    test('count a classification with two requests one time', async () => {
        await fill(boss.id, 199, 0)
        const done = await classify({ subject: UNSURE, body: '[jev:Junk]' })
        expect(done).toMatchObject({ stage: 'full', error: null })
    })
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
        await server.clock.advance(40 * DAY)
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
        await server.clock.advance(31 * DAY)
        expect(await classify({ subject: SURE })).toMatchObject({ label: 'Junk' })
        expect(await usage()).toHaveLength(2)
    })

    test('gives its last part to one of two jobs', async () => {
        replies.push({ status: 400 })
        const { costUsd: estimate } = await classify({ subject: SURE })
        await request('core/probe/reset', {})
        await save('monthly_budget_usd', estimate * 1.5)
        asked.length = 0
        holdRequests()
        const first = await start({ subject: SURE })
        await untilPasses(() => expect(asked).toHaveLength(1))
        // The first request has no answer yet
        const second = await start({ subject: SURE })
        await untilPasses(async () => {
            expect(await toldOf(second)).toMatchObject([
                { result: { error: 'budget_exceeded', costUsd: 0 } },
            ])
        })
        release()
        await finish(first)
        expect(await toldOf(first)).toMatchObject([{ result: { label: 'Junk' } }])
        expect(asked).toHaveLength(1)
    })

    // `settings.test.ts` has the default for a wrong one that is stored
    test('has the default when the server refused a wrong setting', async () => {
        for (const [name, value] of [
            ['monthly_budget_usd', -1],
            ['auto_action_threshold', 0.2],
            ['full_evidence_threshold', '0.1'],
        ] as const) {
            await expect(save(name, value)).rejects.toMatchObject({ reason: 'bad_setting' })
        }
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
        const [row] = await usage()
        expect(row).toMatchObject({ calls: 1 })
        expect(row.cost_usd).toBeCloseTo(0.00001, 12)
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
        // The window starts with the first check, so after an hour no check of another test counts
        await server.clock.advance(HOUR)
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
            const done = await classify({ subject: SURE, users: [owner.id] }, others[name])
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
    test('is one row for a record and a user, and a new result replaces it', async () => {
        const users = [member.id]
        const id = await start({ subject: SURE, mode: 'archives one time', users, preview: true })
        await finish(id)
        const read = async (user: SignedInClient) =>
            (await rows(user, 'core/classifications')).filter(({ record_id }) => record_id === id)
        const [row, ...more] = await read(member)
        expect(more).toEqual([])
        expect(row).toMatchObject({
            app: 'widgets',
            collection: 'widgets/parts',
            classifier_label: labels[1].id,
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
        // Only its user reads it
        expect(await read(boss)).toEqual([])

        replies.push({ status: 400 })
        await ask({ recordId: id, users })
        await finish(id)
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

    /** Runs the job of `onResult` again, as after a stop of the server, with the time of a saved result. */
    async function tellAgain(id: string, created: number) {
        const [{ result, preview, collection }] = await toldOf(id)
        const told = { app: 'widgets', collection, recordId: id, user: boss.id, result, preview }
        const payload = { ...told, created }
        await request('core/probe/enqueue', { name: 'classifier-result', payload })
        await settleJobs(server)
    }

    test('keeps the name of what the package did when a later run gives none', async () => {
        const id = await start({ subject: SURE, mode: 'archives one time' })
        await finish(id)
        const [{ created }] = await savedOf(id)
        await tellAgain(id, Number(created))
        expect(await toldOf(id)).toHaveLength(2)
        expect(await savedOf(id)).toMatchObject([{ applied_action: 'archive' }])
    })

    test('is the newest: a package does not hear of an older one after it', async () => {
        const id = await start({ subject: SURE })
        await finish(id)
        const [{ created }] = await savedOf(id)
        await tellAgain(id, Number(created) - 1)
        expect(await toldOf(id)).toHaveLength(1)
    })

    test('has no text of the package that is no name of an action', async () => {
        const id = await start({ subject: `${SURE} a-title-of-a-text`, mode: 'gives a text' })
        await finish(id)
        expect(await savedOf(id)).toMatchObject([{ applied_action: null, label_name: 'Junk' }])
        expect(linesOf(logs, 'the name of an action has a wrong form', 'widgets')).toHaveLength(1)
        expect(logOf(logs)).not.toContain('a-title-of')
    })

    test('keeps the name of an option that is gone', async () => {
        const [option] = await makeLabels([{ name: 'Old', assignWhen: 'Old', autoAction: false }])
        holdRequests()
        const id = await start({ subject: 'A thing [jev:Old]' })
        await untilPasses(() => expect(asked).toHaveLength(1))
        await remove(boss, 'core/classifier_labels', option.id)
        release()
        await finish(id)
        expect(await toldOf(id)).toMatchObject([{ result: { label: 'Old', option } }])
        expect(await savedOf(id)).toMatchObject([
            { classifier_label: null, label_name: 'Old', error: null },
        ])
    })
})

test('the key and the evidence are in no log and no stored value', async () => {
    // The provider can repeat what it got
    for (const code of [400, 401]) {
        replies.push({ status: code, json: { error: `${KEY} ${PRIVATE}` } })
        expect(JSON.stringify(await classify({ subject: SURE }))).not.toContain(KEY)
        replies.push({ status: code, json: { error: KEY } })
        expect(JSON.stringify([await verify(), await status()])).not.toContain(KEY)
    }
    expect(await verify()).toMatchObject({ ok: true })
    // The payload of a job that waits for its second stage, and of one that waits for its repeat
    replies.push({ json: answerOf('L0', 0.4) }, { status: 503, headers: { 'Retry-After': '10' } })
    await classify({ subject: UNSURE, body: 'The text' })
    expect(asked.at(-1)?.text).toContain(PRIVATE)

    const log = logOf(logs)
    // The log has the failures, so the next checks look at something
    expect(linesOf(logs, 'a request to the provider failed', '401')).not.toEqual([])
    const files = globSync(join(logs, '**/db/**')).filter(path => statSync(path).isFile())
    expect(files.length).toBeGreaterThan(0)
    const stored = files.map(path => readFileSync(path))
    // The payloads are in these files
    expect(stored.some(bytes => bytes.includes('classifier-step'))).toBe(true)
    for (const secret of [KEY, PRIVATE]) {
        expect(log).not.toContain(secret)
        expect(JSON.stringify(await request('core/probe/kv'))).not.toContain(secret)
        expect(stored.some(bytes => bytes.includes(secret))).toBe(false)
    }
})
