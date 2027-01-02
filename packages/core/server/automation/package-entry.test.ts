import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    DISPATCH_JOB,
    type DispatchPayload,
    rowsText,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { ActionResult } from '@tinycld/core/server/internal/automation/runs'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeFixtureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog } from '@tinycld/core/server/internal/server-log'
import { settleJobs, startWithJobs, withDatabase } from '@tinycld/core/server/internal/test-server'
import type {
    CatalogResponse,
    DryRunResponse,
} from '@tinycld/core/shared/internal/lib/automation/api'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'
import stubSchema from '../../../../tests/fixtures/packages/automationstub/schema'
import { shape } from '../../../../tests/fixtures/packages/automationstub/server/shape'

// The package `tests/fixtures/packages/automationstub` runs here as it is written. It imports only public modules of
// core, and core has no line about it.

const root = resolve(import.meta.dirname, '../../../..')
const FIXTURE = join(root, 'tests/fixtures/packages/automationstub')
const GIZMOS = 'automationstub/gizmos'
const PROBE_SECRET = 'the secret of the webhook source'

// The rows of the classifier that no client of this test may write or read, and an event whose job comes late. The test
// makes the payload of that job, because no type check reads this text
const CORE_PROBE = `
import { jobs, rpc } from 'ferrobase:server'
rpc.define('core.probeDispatch', payload => jobs.enqueue('${DISPATCH_JOB}', payload))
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

test('the shape of the fields agrees with the schema', () => {
    const { fields } = stubSchema.compiled.collections.gizmos ?? {}
    for (const [name, given] of Object.entries(shape[GIZMOS]?.fields ?? {})) {
        const field = fields?.[name]
        // A schema names a collection of its own package with no package
        const own = stubSchema.compiled.collections
        const addressOf = (name: string) =>
            Object.hasOwn(own, name) ? `automationstub/${name}` : name
        const target = field?.type === 'relation' ? { target: addressOf(field.target) } : {}
        const rule = field?.read === undefined ? {} : { hasReadRule: true }
        // Automation says `boolean` for the type that Ferrobase names `bool`
        const type = field?.type === 'bool' ? 'boolean' : field?.type
        expect(given, name).toEqual({ type, ...target, ...rule })
    }
})

// The lanes of the features copy the example
test.each(['automation.ts', 'shape.ts'])('docs/automation.md has %s as it is', file => {
    const code = readFileSync(join(FIXTURE, 'server', file), 'utf8')
    const docs = readFileSync(join(root, 'docs/automation.md'), 'utf8')
    expect(docs).toContain(`\`\`\`ts\n${code}\`\`\``)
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

describe('a rule works for what comes after it', () => {
    /** The jobs of `write` that start rules wait until its end, so a rule can change while an event waits. */
    async function whileEventsWait(write: () => Promise<void>) {
        await settleJobs(server)
        withDatabase(server, database =>
            database.exec(`CREATE TRIGGER hold_rules AFTER INSERT ON _jobs WHEN NEW.name = '${DISPATCH_JOB}'
                BEGIN UPDATE _jobs SET run_at = run_at + 60000 WHERE id = NEW.id; END`)
        )
        try {
            await write()
        } finally {
            withDatabase(server, database => database.exec('DROP TRIGGER hold_rules'))
        }
        await settleJobs(server, { delayed: DISPATCH_JOB })
    }

    const recordsOf = async (client: SignedInClient, rule: string) =>
        (await runsOf(client, rule)).map(run => run.record_id)

    const titleHas = (value: string) => ({
        match: 'all',
        groups: [{ match: 'all', conditions: [{ field: 'title', op: 'contains', value }] }],
    })

    test('a rule that is made while an event waits does not run for it', async () => {
        const member = await clients.signIn('member')
        const older = await makeRule(member, 'gizmo-added')
        const before = newId()
        const after = newId()
        let younger = ''
        await whileEventsWait(async () => {
            await addGizmo(member, { id: before })
            younger = await makeRule(member, 'gizmo-added')
            await addGizmo(member, { id: after })
        })
        expect((await recordsOf(member, older)).sort()).toEqual([before, after].sort())
        expect(await recordsOf(member, younger)).toEqual([after])
    })

    test('a rule that is made in the write of the record runs for it', async () => {
        const member = await clients.signIn('member')
        const rule = newId()
        const id = newId()
        await member.connection.write(
            [
                {
                    op: 'insert',
                    collection: 'core/rules',
                    row: {
                        id: rule,
                        name: 'rule',
                        scope: 'personal',
                        owner: member.id,
                        trigger_ref: 'automationstub:gizmo-added',
                        conditions: NO_CONDITIONS,
                        actions: [notify],
                    },
                },
                {
                    op: 'insert',
                    collection: GIZMOS,
                    row: { id, title: 'a gizmo', owner: member.id },
                },
                // The client refuses an object in a field that it does not know as json
            ],
            { jsonFields: new Set(['conditions', 'actions']) }
        )
        expect(await recordsOf(member, rule)).toEqual([id])
    })

    test('a rule that is turned on, or gets the trigger, does not run for what waits', async () => {
        const member = await clients.signIn('member')
        await makeRule(member, 'gizmo-added')
        const turned = await makeRule(member, 'gizmo-added', { enabled: false })
        const moved = await makeRule(member, 'gizmo-deleted')
        const after = newId()
        await whileEventsWait(async () => {
            await addGizmo(member)
            await update(member, 'core/rules', turned, { enabled: true })
            await update(member, 'core/rules', moved, { trigger_ref: 'automationstub:gizmo-added' })
            await addGizmo(member, { id: after })
        })
        expect(await recordsOf(member, turned)).toEqual([after])
        expect(await recordsOf(member, moved)).toEqual([after])
    })

    test('a rule that is corrected runs for what waits', async () => {
        const member = await clients.signIn('member')
        const rule = await makeRule(member, 'gizmo-added', { conditions: titleHas('nothing') })
        const id = newId()
        await whileEventsWait(async () => {
            await addGizmo(member, { id })
            await update(member, 'core/rules', rule, {
                conditions: titleHas('gizmo'),
                actions: [action('core:notify', { title: 'corrected' })],
            })
        })
        expect(await recordsOf(member, rule)).toEqual([id])
    })
})

// Two members, one server. `other` has the records, and nothing of core shows `member` more than the rules of the
// schema of the package do.
describe('a rule sees what its owner sees', () => {
    const SECRET = 'the private note'
    const DENIED = 'The author of this rule may not do this.'
    let member: SignedInClient
    let other: SignedInClient
    let post: Record<'own' | 'foreign', { path: string; action: ReturnType<typeof action> }>

    beforeAll(async () => {
        member = await clients.signIn('member')
        other = await clients.signIn('member')
    })

    // One test must not start the rules of another one
    afterEach(async () => {
        for (const client of [member, other]) {
            const mine = (await rows(client, 'core/rules')).filter(rule => rule.owner === client.id)
            for (const { id } of mine) await remove(client, 'core/rules', id as string)
        }
    })

    const webhookOf = (path: string, port: number) => ({
        path,
        action: action('core:post-webhook', { url: `http://127.0.0.1:${port}${path}` }),
    })
    beforeEach(() => {
        const { port } = outside.address() as AddressInfo
        const id = newId()
        post = {
            own: webhookOf(`/own/${id}`, port),
            foreign: webhookOf(`/foreign/${id}`, port),
        }
    })

    const noteContains = (value: string) => {
        const conditions = [{ field: 'private_note', op: 'contains', value }]
        return { conditions: { match: 'all', groups: [{ match: 'all', conditions }] } }
    }
    const addSecret = (values: Row = {}) => addGizmo(other, { private_note: SECRET, ...values })

    test('no run and no webhook for a gizmo of another member', async () => {
        const values = { actions: [post.foreign.action] }
        const foreign = [
            await makeRule(member, 'gizmo-added', values),
            await makeRule(member, 'gizmo-renamed', values),
        ]
        const mine = await makeRule(other, 'gizmo-added', { actions: [post.own.action] })
        // The member can read the second one, and it is not an event of the member
        for (const shared of [false, true]) {
            const { id } = await addSecret({ shared })
            await update(other, GIZMOS, id, { title: 'another' })
        }
        expect(await runsOf(other, mine)).toHaveLength(2)
        expect(textsAt(post.own.path)).toHaveLength(2)
        for (const rule of foreign) expect(await runsOf(member, rule)).toEqual([])
        expect(textsAt(post.foreign.path)).toEqual([])
    })

    test('no private field in a summary, a template, a condition and a webhook', async () => {
        const copy = { title: '{{title}}: {{private_note}}.' }
        const copyAndPost = (client: SignedInClient, webhook: ReturnType<typeof action>) => {
            const add = action('automationstub:add-gizmo', { ...copy, owner: client.id })
            return makeRule(client, 'gizmo-added', { actions: [add, { ...webhook, uid: 'b' }] })
        }
        const watching = await copyAndPost(member, post.foreign.action)
        const guessing = await makeRule(member, 'gizmo-added', noteContains('private'))
        const mine = await copyAndPost(other, post.own.action)
        const { id } = await addSecret({ watcher: member.id })

        const ofGizmo = async (client: SignedInClient, rule: string) =>
            (await runsOf(client, rule)).filter(run => run.record_id === id)
        const ok = [{ status: 'ok' }, { status: 'ok' }]
        const [run] = await ofGizmo(member, watching)
        expect(run).toMatchObject({ matched: true, results: ok })
        // Soft: a leak shows each place where the note comes out
        expect.soft(run?.trigger_summary).toEqual({ title: 'a gizmo' })
        expect.soft(await ofGizmo(member, guessing)).toMatchObject([{ matched: false }])
        const titles = async (client: SignedInClient) =>
            (await gizmosOf(client)).filter(row => row.owner === client.id).map(row => row.title)
        expect.soft(await titles(member)).toContain('a gizmo: .')
        const sent = textsAt(post.foreign.path)
        expect(sent.length).toBeGreaterThan(0)
        expect.soft(sent.join()).not.toContain(SECRET)

        // The owner of the gizmo gets the note in each of these places
        const [full] = await ofGizmo(other, mine)
        const fields = { title: 'a gizmo', private_note: SECRET }
        expect(full?.trigger_summary).toEqual(fields)
        expect(await titles(other)).toContain(`a gizmo: ${SECRET}.`)
        expect(textsAt(post.own.path).map(text => JSON.parse(text).record)).toContainEqual(fields)
    })

    // The gizmo was of `other`, with the note SECRET. Before the job of the event, `other` changed the note, and the
    // member got the gizmo. The member may read the note now, and could never read SECRET.
    test('a private value from before the owner could read it stays hidden', async () => {
        const copy = { title: '{{title}}: {{private_note}}.', owner: member.id }
        const add = { ...action('automationstub:add-gizmo', copy), uid: 'b' }
        const actions = [post.foreign.action, add]
        const { id } = await addGizmo(member, { title: 'given', private_note: 'cleared' })
        // The real event of the gizmo is before the rules
        await settleJobs(server)
        const guessing = await makeRule(member, 'gizmo-added', noteContains('private'))
        const rule = await makeRule(member, 'gizmo-added', { actions })
        const lateEvent = (private_note: string) => {
            const snapshot = { title: 'given', private_note, owner: other.id, watcher: member.id }
            const of = { collection: GIZMOS, operation: 'create' } as const
            const facts = { ...of, keys: Object.keys(snapshot) }
            const payload: DispatchPayload = {
                triggerRef: 'automationstub:gizmo-added',
                changes: rowsText([{ ...of, id, snapshot, changed: [] }], facts),
                facts,
                depth: 0,
                sourceRule: null,
            }
            return call(member, 'core.probeDispatch', payload)
        }
        const ofGizmo = async (ruleId: string) =>
            (await runsOf(member, ruleId)).filter(run => run.record_id === id)
        const titles = async () => (await gizmosOf(member)).map(({ title }) => title)
        const sent = () => textsAt(post.foreign.path).map(text => JSON.parse(text).record)

        await lateEvent(SECRET)
        expect(await ofGizmo(rule)).toMatchObject([{ matched: true }])
        expect.soft((await ofGizmo(rule))[0]?.trigger_summary).toEqual({ title: 'given' })
        expect.soft((await ofGizmo(guessing)).map(({ matched }) => matched)).not.toContain(true)
        expect.soft(await titles()).toContain('given: .')
        expect.soft(sent()).toContainEqual({ title: 'given' })
        expect.soft(textsAt(post.foreign.path).join()).not.toContain(SECRET)

        // The same value as now is no secret
        await lateEvent('cleared')
        const summaries = (await ofGizmo(rule)).map(run => run.trigger_summary)
        const full = { title: 'given', private_note: 'cleared' }
        expect(summaries).toContainEqual(full)
        expect(await titles()).toContain('given: cleared.')
        expect(sent()).toContainEqual(full)
    })

    test('an update that moves a gizmo is an event of the new owner only', async () => {
        const before = await makeRule(other, 'gizmo-renamed', { actions: [post.foreign.action] })
        const after = await makeRule(member, 'gizmo-renamed', { actions: [post.own.action] })
        const gone = await makeRule(other, 'gizmo-deleted')
        // The old owner can still read it, and it is not an event of the old owner
        const { id } = await addSecret({ shared: true })
        const gift = { gizmo: id, user: member.id, title: 'a gift' }
        await call(other, 'automationstub.giveGizmo', gift)
        const [run, ...more] = await runsOf(member, after)
        expect(run?.trigger_summary).toEqual({ title: 'a gift' })
        expect(more).toEqual([])
        expect(textsAt(post.own.path)).toHaveLength(1)
        expect(await runsOf(other, before)).toEqual([])
        expect(textsAt(post.foreign.path)).toEqual([])
        await remove(member, GIZMOS, id)
        expect(await runsOf(other, gone)).toEqual([])
    })

    test('a guest has no rule and no dry run', async () => {
        const guest = await clients.signIn('guest')
        await expect(makeRule(guest, 'gizmo-added')).rejects.toMatchObject(denied)
        await expect(dryRun(guest)).rejects.toThrow('A guest cannot use automation.')
        const { id } = await addSecret({ watcher: guest.id, shared: true })
        await settleJobs(server)
        expect((await gizmosOf(guest)).filter(row => row.id === id)).toEqual([])
        expect(await rows(guest, 'core/rule_runs')).toEqual([])
    })

    test('a person who becomes a guest gets no value and no action', async () => {
        const person = await clients.signIn('member')
        const { fetch } = await server.signInAs('admin@tinycld.org')
        const setRole = async (role: string) => {
            const answer = await fetch(`/api/auth/admin/users/${person.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ role }),
            })
            expect(answer.status).toBe(200)
        }
        const rule = await makeRule(person, 'gizmo-added', { actions: [post.foreign.action] })
        await setRole('guest')
        await addSecret({ watcher: person.id })
        expect(await runsOf(person, rule)).toEqual([])
        // Only a member reads the history, so the person must be one again to see what the rule did
        await setRole('member')
        expect(await runsOf(person, rule)).toMatchObject([
            {
                matched: false,
                trigger_summary: {},
                error: 'The author of this rule cannot use rules any more.',
            },
        ])
        expect(textsAt(post.foreign.path)).toEqual([])
        await remove(person, 'core/rules', rule)
    })

    test('a native action cannot change a gizmo of another member', async () => {
        const rename = action('automationstub:rename-gizmo', { title: 'stolen' })
        const rule = await makeRule(member, 'gizmo-added', { actions: [rename] })
        const { id } = await addSecret({ watcher: member.id })
        expect(await runsOf(member, rule)).toMatchObject([
            { results: [{ ref: rename.ref, status: 'error', message: DENIED }] },
        ])
        const found = (await gizmosOf(other)).find(row => row.id === id)
        expect(found?.title).toBe('a gizmo')
    })

    test('a record action cannot make a gizmo of another member', async () => {
        const add = action('automationstub:add-gizmo', { title: 'forced', owner: other.id })
        const rule = await makeRule(member, 'gizmo-added', { actions: [add] })
        await addGizmo(member)
        expect(await runsOf(member, rule)).toMatchObject([
            { results: [{ ref: add.ref, status: 'error', message: DENIED }] },
        ])
        expect((await gizmosOf(other)).filter(({ title }) => title === 'forced')).toEqual([])
    })

    test('an action of a member who may only read the package cannot write', async () => {
        const add = action('automationstub:add-gizmo', { title: 'refused', owner: member.id })
        const rule = await makeRule(member, 'gizmo-added', { actions: [add] })
        const access = {
            id: newId(),
            user: member.id,
            pkg: 'automationstub',
            access: 'readonly',
        }
        await insert(boss, 'core/org_pkg_access', access)
        // The later tests let `member` write a gizmo
        onTestFinished(() => remove(boss, 'core/org_pkg_access', access.id))
        await addSecret({ watcher: member.id })
        expect(await runsOf(member, rule)).toMatchObject([
            { results: [{ ref: add.ref, status: 'error' }] },
        ])
        expect((await gizmosOf(member)).filter(({ title }) => title === 'refused')).toEqual([])
    })

    // The function writes with full authority, so the guard of the package does not see the person
    test('a member who may only read the package cannot give a gizmo away', async () => {
        const reader = await clients.signIn('member')
        const { id } = await addGizmo(reader, { title: 'kept' })
        const access = { user: reader.id, pkg: 'automationstub', access: 'readonly' }
        await insert(boss, 'core/org_pkg_access', { id: newId(), ...access })
        const gift = { gizmo: id, user: member.id, title: 'given' }
        await expect(call(reader, 'automationstub.giveGizmo', gift)).rejects.toMatchObject({
            reason: 'package_read_only',
        })
        const kept = (await gizmosOf(reader)).filter(row => row.id === id)
        expect(kept).toMatchObject([{ title: 'kept', owner: reader.id }])
    })

    test('a deleted gizmo is an event of its last owner only, with no private field', async () => {
        const mine = await makeRule(other, 'gizmo-deleted', { actions: [post.own.action] })
        const foreign = await makeRule(member, 'gizmo-deleted', { actions: [post.foreign.action] })
        // Before the delete, the member can read it for two reasons
        const { id } = await addSecret({ watcher: member.id, shared: true })
        await remove(other, GIZMOS, id)
        const summary = { title: 'a gizmo' }
        const runs = await runsOf(other, mine)
        expect(runs.map(run => run.trigger_summary)).toEqual([summary])
        expect(textsAt(post.own.path).map(text => JSON.parse(text).record)).toEqual([summary])
        expect(await runsOf(member, foreign)).toEqual([])
        expect(textsAt(post.foreign.path)).toEqual([])
    })

    test('a dry run has no gizmo and no private field of another member', async () => {
        const reader = await clients.signIn('member')
        const { id: own } = await addGizmo(reader, { title: 'own', private_note: 'own note' })
        await addSecret()
        await addSecret({ shared: true })
        const { id: watched } = await addSecret({ watcher: reader.id })
        expect(await dryRun(reader)).toEqual({
            total: 2,
            matches: [
                { id: watched, summary: { title: 'a gizmo' } },
                { id: own, summary: { title: 'own', private_note: 'own note' } },
            ],
        })
        const byNote = await dryRun(reader, 'gizmo-added', noteContains('note'))
        expect(byNote.matches.map(({ id }) => id)).toEqual([own])
        expect(await dryRun(reader, 'gizmo-renamed')).toMatchObject({ total: 1 })
    })

    test('the history has no run of another member and none of the organization', async () => {
        const mine = await makeRule(other, 'gizmo-added')
        const ofOrg = await makeRule(boss, 'gizmo-added', { scope: 'org' })
        await addSecret({ watcher: member.id, shared: true })
        const full = [{ trigger_summary: { private_note: SECRET } }]
        expect(await runsOf(other, mine)).toMatchObject(full)
        // The schema of the package names the field in the trigger, so a rule of the organization has it
        expect(await runsOf(boss, ofOrg)).toMatchObject(full)
        expect(await runsOf(member, mine)).toEqual([])
        expect(await runsOf(member, ofOrg)).toEqual([])
        expect(JSON.stringify(await rows(member, 'core/rule_runs'))).not.toContain(SECRET)
        await remove(boss, 'core/rules', ofOrg)
    })
})

// A rule names a record in a param or in a condition. The save asks that the person who saves reads it, and that it agrees
// with `relationMatch`. A run asks again.
describe('a record that a rule names', () => {
    const REFUSED = 'This action cannot use the record that the rule names.'
    let member: SignedInClient
    let other: SignedInClient

    beforeAll(async () => {
        member = await clients.signIn('member')
        other = await clients.signIn('member')
    })

    const follow = (gizmo: string, uid = 'a') =>
        action('automationstub:follow-gizmo', { gizmo }, uid)
    const withTwin = (value: string, op = 'is') => ({
        match: 'all',
        groups: [{ match: 'all', conditions: [{ field: 'twin', op, value }] }],
    })
    const paramAt = 'actions.0.params.gizmo'
    const valueAt = 'conditions.groups.0.conditions.0.value'
    const refusedAt = (field: string) => ({ code: 'rejected', reason: 'record_unavailable', field })
    const idOf = async (client: SignedInClient, values: Row = {}) =>
        (await addGizmo(client, values)).id as string

    /** The ids that no rule of `member` can name. */
    const unusable = async () => {
        const gone = await idOf(member)
        await remove(member, GIZMOS, gone)
        return {
            'of another person': await idOf(other),
            'that is gone': gone,
            'that does not match': await idOf(member, { shared: true }),
            'that never was': newId(),
        }
    }

    test('a condition on a record that is gone at the run does not match, and is no error', async () => {
        const twin = await idOf(member)
        const rule = await makeRule(member, 'gizmo-paired', { conditions: withTwin(twin) })
        const paired = await idOf(member)
        await remove(member, GIZMOS, twin)
        const other = await idOf(member)
        await update(member, GIZMOS, paired, { twin: other })
        expect(await runsOf(member, rule)).toMatchObject([{ matched: false, results: [] }])
    })

    test('the catalog has the match of the picker of a condition and of a param', async () => {
        const catalog = (await call(member, 'core.automationCatalog', null)) as CatalogResponse
        const trigger = catalog.triggers.find(({ ref }) => ref === 'automationstub:gizmo-paired')
        const match = { relationTarget: GIZMOS, relationMatch: { shared: false } }
        expect(trigger?.fields.find(({ key }) => key === 'twin')).toMatchObject(match)
        const found = catalog.actions.find(({ ref }) => ref === 'automationstub:follow-gizmo')
        expect(found?.params[0]?.field).toMatchObject(match)
    })

    test('a save refuses a param with a record that the person cannot use', async () => {
        for (const [what, gizmo] of Object.entries(await unusable())) {
            await expect(
                makeRule(member, 'gizmo-added', { actions: [follow(gizmo)] }),
                what
            ).rejects.toMatchObject(refusedAt(paramAt))
        }
        const mine = await idOf(member)
        const rule = await makeRule(member, 'gizmo-added', { actions: [follow(mine)] })
        const foreign = await idOf(other)
        await expect(
            update(member, 'core/rules', rule, { actions: [follow(foreign)] })
        ).rejects.toMatchObject(refusedAt(paramAt))
    })

    test('a save refuses a condition with a record that the person cannot use', async () => {
        for (const [what, gizmo] of Object.entries(await unusable())) {
            await expect(
                makeRule(member, 'gizmo-paired', { conditions: withTwin(gizmo) }),
                what
            ).rejects.toMatchObject(refusedAt(valueAt))
        }
        const mine = await idOf(member)
        const rule = await makeRule(member, 'gizmo-paired', { conditions: withTwin(mine) })
        const foreign = await idOf(other)
        await expect(
            update(member, 'core/rules', rule, { conditions: withTwin(foreign, 'is_not') })
        ).rejects.toMatchObject(refusedAt(valueAt))
    })

    test('a save of another part keeps a record that is gone', async () => {
        const gizmo = await idOf(member)
        const conditions = withTwin(gizmo)
        const actions = [follow(gizmo)]
        const rule = await makeRule(member, 'gizmo-paired', { conditions, actions })
        await remove(member, GIZMOS, gizmo)
        await update(member, 'core/rules', rule, { name: 'renamed', enabled: false })
        // The same action and condition again, with one more of each
        const empty = { match: 'all', conditions: [{ field: 'twin', op: 'is_empty' }] }
        await update(member, 'core/rules', rule, {
            conditions: { match: 'any', groups: [...conditions.groups, empty] },
            actions: [...actions, { ...notify, uid: 'b' }],
        })
    })

    test('a run asks again, after the record is gone or out of reach', async () => {
        const gone = await idOf(member)
        const lost = await idOf(other, { watcher: member.id })
        // The rules of earlier tests are on, so each new gizmo has a job, which reads the rules when it runs. A late one
        // would find the rules below, and they would run for a gizmo that was there before them
        await settleJobs(server)
        const rules = [
            await makeRule(member, 'gizmo-added', { actions: [follow(gone)] }),
            await makeRule(member, 'gizmo-added', { actions: [follow(lost)] }),
        ]
        await remove(member, GIZMOS, gone)
        await update(other, GIZMOS, lost, { watcher: null })
        await addGizmo(member)
        for (const rule of rules) {
            expect(await runsOf(member, rule)).toMatchObject([
                { results: [{ status: 'error', message: REFUSED }] },
            ])
        }
    })

    test('a run uses a record that the person can use', async () => {
        const twin = await idOf(member)
        const rule = await makeRule(member, 'gizmo-paired', {
            conditions: withTwin(twin),
            actions: [follow(twin)],
        })
        const { id } = await addGizmo(member)
        await update(member, GIZMOS, id as string, { twin })
        expect(await runsOf(member, rule)).toMatchObject([
            { matched: true, results: [{ status: 'ok' }] },
        ])
    })
})
