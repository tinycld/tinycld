import { spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, cpSync, globSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import type { ActionResult } from '@tinycld/core/server/internal/automation/runs'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeFixtureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog } from '@tinycld/core/server/internal/server-log'
import { settleJobs, startWithJobs } from '@tinycld/core/server/internal/test-server'
import type { DryRunResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

// The package `tests/fixtures/packages/automationstub` runs here as it is written. It imports only public modules of
// core, and core has no line about it.

const root = resolve(import.meta.dirname, '../../../..')
const GIZMOS = 'automationstub/gizmos'
const PROBE_SECRET = 'the secret of the webhook source'

// The rows of the classifier that no client of this test may write or read
const CORE_PROBE = `
import { rpc } from 'ferrobase:server'
rpc.define('core.probeLabel', async ({ name, position }, { admin: { db } }) => {
    const { id: label } = await db.create('core/labels', { name, color: 'red', scope: 'shared' })
    await db.create('core/classifier_labels', { app: 'automationstub', name, label, assign_when: name, position })
    return label
})
rpc.define('core.probeSaved', (_args, { admin: { db } }) => db.find('core/classifications'))
`

const asked: { path: string; text: string }[] = []
/** The provider of the classifier, at `/decide`, and the receiver of the webhooks of the rules. */
const outside: Server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request.setEncoding('utf8')) text += chunk
    asked.push({ path: request.url ?? '', text })
    const label = { choice: 'L1', confidence: 0.95, probabilities: { L0: 0, L1: 1 } }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ answers: { label }, usage: { cost: 0.00001 } }))
})
const textsAt = (path: string) => asked.filter(one => one.path === path).map(({ text }) => text)

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

beforeAll(async () => {
    outside.listen(0, '127.0.0.1')
    await once(outside, 'listening')
    const { port } = outside.address() as AddressInfo
    app = makeFixtureApp('automationstub')
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), CORE_PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './probe'\n")
    const prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])
    // Beside the app, so `app.remove()` removes the log too
    const logs = join(app.dir, '../logs')
    mkdirSync(logs)
    vi.stubEnv('FERROBASE_PKG_AUTOMATIONSTUB_PROBE', PROBE_SECRET)
    vi.stubEnv('FERROBASE_FETCH_ALLOW_CIDR', '127.0.0.1/32')
    vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_ENDPOINT', `http://127.0.0.1:${port}/decide`)
    vi.stubEnv('FERROBASE_PKG_CORE_CLASSIFIER_API_KEY', 'test-key')
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, env: 'test', binary, prebuilt }))
    )
    vi.unstubAllEnvs()
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    outside.closeAllConnections()
    outside.close()
    app?.remove()
})

afterEach(() => settleJobs(server))

type Run = Row & { id: string; results: ActionResult[]; trigger_summary: Row }

const action = (ref: string, params: Record<string, string> = {}, uid = 'a') => ({
    uid,
    ref,
    params,
})
const notify = action('core:notify', { title: 'About {{title}}' })

const NO_CONDITIONS = { match: 'all', groups: [] }

async function makeRule(client: SignedInClient, trigger: string, values: Row = {}) {
    const row = {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: `automationstub:${trigger}`,
        conditions: NO_CONDITIONS,
        actions: [notify],
        ...values,
    }
    await insert(client, 'core/rules', row)
    return row.id
}

const addGizmo = (client: SignedInClient, values: Row = {}) =>
    insert(client, GIZMOS, { id: newId(), title: 'a gizmo', owner: client.id, ...values })
const gizmosOf = (client: SignedInClient) => rows(client, GIZMOS)

async function runsOf(client: SignedInClient, rule: string) {
    await settleJobs(server)
    const all = (await rows(client, 'core/rule_runs')) as Run[]
    return all.filter(run => run.rule === rule)
}

const call = ({ connection }: SignedInClient, name: string, args: unknown = {}) =>
    connection.call(name, args) as Promise<unknown>

const dryRun = (client: SignedInClient, trigger = 'gizmo-added', values: Row = {}) =>
    call(client, 'automationstub.automationDryRun', {
        trigger: `automationstub:${trigger}`,
        triggerConfig: {},
        conditions: NO_CONDITIONS,
        scope: 'personal',
        ...values,
    }) as Promise<DryRunResponse>

test.each([
    { project: 'packages/automationstub', file: 'schema.ts' },
    { project: 'packages/automationstub/server', file: 'automation.ts' },
])('$project has correct types with only the public modules of core', ({ project, file }) => {
    for (const types of globSync('*.d.ts', { cwd: root })) {
        cpSync(join(root, types), join(app.dir, types))
    }
    app.run(['types'])
    const tsc = join(root, 'node_modules/.bin/tsc')
    const args = ['--noEmit', '--listFiles', '-p', project]
    const { stdout } = spawnSync(tsc, args, { cwd: app.dir, encoding: 'utf8' })
    const lines = stdout.split('\n').filter(line => line !== '')
    // `tsc` looked at the file, and each line is the path of a file and not an error
    expect(lines.filter(line => line.endsWith(`/${project}/${file}`))).toHaveLength(1)
    expect(lines.filter(line => !line.startsWith('/'))).toEqual([])
})

describe('a package gives core', () => {
    test('triggers that start a rule', async () => {
        const member = await clients.signIn('member')
        const added = await makeRule(member, 'gizmo-added')
        const renamed = await makeRule(member, 'gizmo-renamed')
        const deleted = await makeRule(member, 'gizmo-deleted')
        const { id } = await addGizmo(member)
        expect(await runsOf(member, added)).toMatchObject([
            { matched: true, results: [{ ref: 'core:notify', status: 'ok' }] },
        ])
        await update(member, GIZMOS, id, { private_note: 'not watched' })
        expect(await runsOf(member, renamed)).toEqual([])
        await update(member, GIZMOS, id, { title: 'another' })
        expect(await runsOf(member, renamed)).toHaveLength(1)
        await remove(member, GIZMOS, id)
        expect(await runsOf(member, deleted)).toHaveLength(1)
        expect(await runsOf(member, added)).toHaveLength(1)
    })

    test('a record action and a native one', async () => {
        const member = await clients.signIn('member')
        const add = { title: 'copy of {{title}}', owner: member.id }
        const rule = await makeRule(member, 'gizmo-added', {
            actions: [
                action('automationstub:rename-gizmo', { title: 'new' }),
                action('automationstub:add-gizmo', add, 'b'),
            ],
        })
        await addGizmo(member)
        expect(await runsOf(member, rule)).toMatchObject([
            { results: [{ status: 'ok' }, { status: 'ok' }] },
        ])
        const titles = (await gizmosOf(member)).map(({ title }) => title)
        expect(titles.sort()).toEqual(['copy of a gizmo', 'new'])
    })

    test('rules that start each other, and they stop at depth 3', async () => {
        const member = await clients.signIn('member')
        const ping = await makeRule(member, 'gizmo-added', {
            name: 'ping',
            actions: [action('automationstub:rename-gizmo', { title: 'pong' })],
        })
        const pong = await makeRule(member, 'gizmo-renamed', {
            name: 'pong',
            actions: [action('automationstub:add-gizmo', { title: 'ping', owner: member.id })],
        })
        await addGizmo(member)
        // Added at depth 0, renamed at 1, added at 2, renamed at 3. The gizmo of the last run starts nothing
        expect(await runsOf(member, ping)).toHaveLength(2)
        expect(await runsOf(member, pong)).toHaveLength(2)
        expect(await gizmosOf(member)).toHaveLength(3)
    })

    test('a dry run', async () => {
        const member = await clients.signIn('member')
        await addGizmo(member)
        expect((await dryRun(member)).total).toBe(1)
    })

    test('a send guard', async () => {
        const member = await clients.signIn('member')
        const email = { to: 'ada@x.test', subject: 'About {{title}}', body: 'It is here.' }
        const rule = await makeRule(member, 'gizmo-added', {
            actions: [action('core:send-email', email)],
        })
        await addGizmo(member, { title: 'automatic' })
        expect(await runsOf(member, rule)).toMatchObject([
            { results: [{ status: 'skipped', message: 'A machine made this gizmo.' }] },
        ])
    })

    test('a webhook source', async () => {
        const member = await clients.signIn('member')
        const { id: gizmo } = await addGizmo(member)
        const post = (secret: string) => {
            const body = JSON.stringify({ gizmo, title: 'from outside' })
            const id = crypto.randomUUID()
            const time = String(Math.floor(Date.now() / 1000))
            const signed = `v1\n${id}\n${time}\nrenamed\n${body}`
            const signature = createHmac('sha256', secret).update(signed).digest('hex')
            return fetch(`${server.url}/api/core/webhooks/probe`, {
                method: 'POST',
                headers: {
                    'X-TinyCld-Delivery': id,
                    'X-TinyCld-Timestamp': time,
                    'X-TinyCld-Event': 'renamed',
                    'X-TinyCld-Signature-256': `sha256=${signature}`,
                },
                body,
            })
        }
        expect((await post('another secret')).ok).toBe(false)
        await settleJobs(server)
        expect(await gizmosOf(member)).toMatchObject([{ title: 'a gizmo' }])
        expect((await post(PROBE_SECRET)).ok).toBe(true)
        await settleJobs(server)
        expect(await gizmosOf(member)).toMatchObject([{ id: gizmo, title: 'from outside' }])
    })

    test('a classification, and it gets the result', async () => {
        const member = await clients.signIn('member')
        await call(boss, 'core.probeLabel', { name: 'Work', position: 0 })
        const junk = await call(boss, 'core.probeLabel', { name: 'Junk', position: 1 })
        const { id } = await addGizmo(member, { title: 'to classify', private_note: 'for me' })
        expect(await call(member, 'automationstub.foundClassifier')).toBeNull()
        await call(member, 'automationstub.classify', { gizmo: id })
        await settleJobs(server)
        expect(await call(member, 'automationstub.foundClassifier')).toBe(true)
        expect(await gizmosOf(member)).toMatchObject([{ id, label: junk }])
        expect(await call(boss, 'core.probeSaved')).toMatchObject([
            { record_id: id, user: member.id, error: null, applied_action: 'label' },
        ])
        const [sent, ...more] = textsAt('/decide')
        expect(more).toEqual([])
        expect(sent).toContain('to classify')
        expect(sent).not.toContain('for me')
    })
})
