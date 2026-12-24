import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { settleJobs, startWithJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// The full example of "The classifier" in CONVERSION.md runs here, as it is written there.

const root = resolve(import.meta.dirname, '../../../..')
const IMPORT = /import \{([^}]*)\} from '@tinycld\/core\/server\/classifier'\n/

function readExample(): string {
    const blocks = readFileSync(join(root, 'CONVERSION.md'), 'utf8').matchAll(
        /```ts\n([\s\S]*?)```/g
    )
    const [example, ...more] = [...blocks]
        .map(([, code]) => code)
        .filter(code => code.includes('provideClassification('))
    expect(more).toEqual([])
    expect(example).toMatch(IMPORT)
    return example
}

const CORE_PROBE = `
import { jobs, routes } from 'ferrobase:server'
import * as classifier from '@tinycld/core/server/classifier'
globalThis.classifier = classifier
routes.post('/probe/label', async (request, { admin: { db } }) => {
    const { name, position } = await request.json()
    const { id: label } = await db.create('core/labels', { name, color: 'red', scope: 'shared' })
    await db.create('core/classifier_labels', { app: 'widgets', name, label, assign_when: name, auto_action: true, position })
    return Response.json(label)
}, { public: true })
routes.get('/probe/saved', async (_request, { admin: { db } }) =>
    Response.json(await db.find('core/classifications')), { public: true })
`
const SCHEMA = `
import { and, bool, collection, defineSchema, eq, exists, relation, text, user } from '@ferrobase/client/schema'
const order_members = collection({
    fields: {
        order_id: text({ required: true }),
        user: relation('users', { required: true }),
        label: text(),
        archived: bool({ default: false }),
    },
    rules: { read: row => eq(row.user, user.id), update: row => eq(row.user, user.id) },
})
export default defineSchema({
    order_members,
    settings: collection({ fields: { user: relation('users', { required: true }), archives: bool({ default: false }) } }),
    orders: collection({
        fields: { customer: text(), title: text(), notes: text() },
        rules: { read: row => exists(order_members, each => and(eq(each.order_id, row.id), eq(each.user, user.id))) },
    }),
})
`
const ROUTES = `
import './classify'
import { routes } from 'ferrobase:server'
routes.post('/order', async (request, { admin: { db } }) => {
    const { order, members, archiver } = await request.json()
    await db.create('widgets/settings', { user: archiver, archives: true })
    await db.transaction(async tx => {
        for (const user of members) await tx.create('widgets/order_members', { order_id: order.id, user })
        await tx.create('widgets/orders', order)
    })
    return Response.json(null)
}, { public: true })
routes.get('/members', async (_request, { admin: { db } }) =>
    Response.json(await db.find('widgets/order_members')), { public: true })
`

const asked: string[] = []
const provider: Server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request.setEncoding('utf8')) text += chunk
    asked.push(text)
    // The first answer is not sure, so the example gives its text too
    const isFull = JSON.parse(text).state.evidence_stage === 'full'
    const probabilities = { L0: 0, L1: 1 }
    const label = { choice: 'L1', confidence: isFull ? 0.95 : 0.3, probabilities }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ answers: { label }, usage: { cost: 0.00001 } }))
})

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const { port } = provider.address() as AddressInfo
    app = makeScratchApp({
        'schema.ts': SCHEMA,
        'server/index.ts': ROUTES,
        'server/classify.ts': readExample(),
    })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), CORE_PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    vi.stubEnv('FERROBASE_FETCH_ALLOW_CIDR', '127.0.0.1/32')
    vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_ENDPOINT', `http://127.0.0.1:${port}/decide`)
    vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_API_KEY', 'test-key')
})

afterAll(async () => {
    await server?.stop()
    vi.unstubAllEnvs()
    provider.closeAllConnections()
    provider.close()
    app?.remove()
})

async function request(path: string, body?: unknown) {
    const response = await fetch(`${server.url}/api/${path}`, {
        ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
    })
    expect(response.status, path).toBe(200)
    return response.json()
}

test('the example of the docs has correct types', () => {
    app.run(['types'])
    const { stdout } = spawnSync(
        join(root, 'node_modules/.bin/tsc'),
        ['--noEmit', '--listFiles', '-p', 'packages/widgets/server'],
        { cwd: app.dir, encoding: 'utf8' }
    )
    // The list of the files has it one time, so `tsc` looked at it. An error in it is one more line
    expect(stdout.split('\n').filter(line => line.includes('classify.ts'))).toEqual([
        expect.stringMatching(/\/packages\/widgets\/server\/classify\.ts$/),
    ])
})

test('the example of the docs classifies an order for each of its members', async () => {
    // A package cannot import core before G25 closes, and the packages of an app share the globals
    const path = join(app.dir, 'packages/widgets/server/classify.ts')
    writeFileSync(
        path,
        readExample().replace(IMPORT, (_all, names) => `const {${names}} = globalThis.classifier\n`)
    )
    server = await startWithJobs(() =>
        startServer({ app: app.dir, env: 'test', binary: app.binary })
    )
    const labels = [
        await request('core/probe/label', { name: 'Work', position: 0 }),
        await request('core/probe/label', { name: 'Junk', position: 1 }),
    ]
    const [archiver, other, stranger] = [
        await server.signIn({ role: 'member' }),
        await server.signIn({ role: 'member' }),
        await server.signIn({ role: 'member' }),
    ].map(({ id }) => id)
    // An order with no customer: the field is null
    const order = { id: newId(), title: 'An offer', notes: 'The full text' }
    const members = [archiver, other]
    await request('widgets/order', { order, members, archiver })
    await settleJobs(server)

    const byUser = (all: Row[]) => new Map(all.map(row => [row.user, row]))
    const rows = byUser(await request('widgets/members'))
    expect(rows.get(archiver)).toMatchObject({ label: labels[1], archived: true })
    expect(rows.get(other)).toMatchObject({ label: labels[1], archived: false })
    const saved = byUser(await request('core/probe/saved'))
    expect(saved.get(archiver)).toMatchObject({ error: null, applied_action: 'label_archive' })
    expect(saved.get(other)).toMatchObject({ error: null, applied_action: 'label' })
    expect(saved.has(stranger)).toBe(false)
    expect(asked.some(text => text.includes('The full text'))).toBe(true)
})
