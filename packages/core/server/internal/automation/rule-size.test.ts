// The jobs that read the rules of all people. A rule of one person can fill the memory of a job, and nothing in the job can
// catch that. So these tests look at the rules of ANOTHER person.

import { readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { RULE_COST } from '@tinycld/core/server/internal/automation/limits'
import {
    DISPATCH_JOB,
    type DispatchPayload,
} from '@tinycld/core/server/internal/automation/on-changes'
import { copyRule } from '@tinycld/core/server/internal/automation/test-rule-rows'
import { CALL_MEMORY } from '@tinycld/core/server/internal/call-memory'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    allowSql,
    makeScratchApp,
    removeSchedules,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import { logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
    untilPasses,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import {
    LARGEST_SIZE,
    RULE_LIMITS,
    sizeOfRule,
} from '@tinycld/core/shared/internal/lib/automation/rule-size'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
} from 'vitest'

// No client reads the runs of another person, and no package can import the engine. So the server code of core in the copy
// of the app does these, and registers a fictional package.
const PROBE = `
import { db, hooks, jobs, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

hooks.before('core/rules', 'update', async ({ record, old }) => {
    if (old.enabled && !record.enabled && (await kv.get('stays-on')) !== null) throw new Error('this rule stays on')
})

const FIELDS = ['name', 'user']
const outcomeOf = read => read.then(answer => (answer === null ? 'nothing' : 'a value'), error => error.message)

provideAutomation(
    'gadgets',
    {
        triggers: [
            { id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: FIELDS },
            { id: 'label-told', label: 'Told', collection: 'core/labels', on: 'create', fields: FIELDS },
        ],
        actions: [
            { id: 'note', label: 'Note', kind: 'native' },
            { id: 'read-late', label: 'Read', kind: 'native' },
            { id: 'many', label: 'Many', kind: 'native', params: [...'abcdefghij'].map(key => ({ key, label: key, type: 'text' })) },
        ],
    },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': { fields: { name: { type: 'text' }, user: { type: 'relation', target: 'users' } } },
            users: { fields: { name: { type: 'text' } } },
        },
        triggers: {
            'label-added': {
                accepts: async () => {
                    if (await kv.get('closed')) throw new Error('not now')
                    return true
                },
                // One event can belong to many people
                owners: async () => {
                    await kv.set('asked', ((await kv.get('asked')) ?? 0) + 1)
                    return (await kv.get('owners')) ?? []
                },
                files: async () => [{ field: 'f', name: 'n', fileId: 'x' }],
            },
            // The one with \`onRun\`
            'label-told': {
                owners: async () => (await kv.get('owners')) ?? [],
                wantsRule: (_config, { name }) => {
                    while (name === 'hangs') {}
                    // More than a call has: the server ends the call for such a record
                    if (name === 'eats') return new Uint8Array(32 * 1024 * 1024).length > 0
                    return true
                },
                onRun: ({ rule }) => kv.set('told:' + rule.id, rule.name.length),
            },
        },
        actions: {
            note: { run: async () => {} },
            many: { run: async () => {} },
            'read-late': {
                run: async ctx => {
                    await kv.set('held', true)
                    while ((await kv.get('released')) === null) ctx.signal.throwIfAborted()
                    await kv.set('outcomes', {
                        get: await outcomeOf(ctx.db.get('users', ctx.owner.id)),
                        find: await outcomeOf(ctx.db.find('core/labels', { limit: 1 })),
                        files: await outcomeOf(ctx.files()),
                        row: await outcomeOf(ctx.row()),
                    })
                },
            },
        },
    }
)

rpc.define('core.probeSize', async ({ op, id, ids, key, value, text, size, collection, where }, ctx) => {
    const { db } = ctx.admin
    if (op === 'due') return void (await db.sql\`UPDATE core_rules SET next_run_at = 1 WHERE id IN (SELECT value FROM json_each(\${ids}))\`)
    // More actions than a save takes
    if (op === 'grow') return void (await db.sql\`
        UPDATE core_rules SET size = \${size}, actions = (
            WITH RECURSIVE action(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM action WHERE n < \${value})
            SELECT json_group_array(json_object('uid', '' || n, 'ref', 'gadgets:note', 'params', json_object('title', \${text}))) FROM action
        ) WHERE id = \${id}\`)
    // A large record with no event: the test makes its job itself
    if (op === 'large label') return db.transaction(async tx => {
        const { id } = await tx.create('core/labels', { name: 'eats', color: 'red', scope: 'shared' })
        await tx.sql\`UPDATE core_labels SET color = replace(hex(zeroblob(1850000)), '0', 'x') WHERE id = \${id}\`
        return id
    })
    // Not the plan and the summary: the runs of large rules do not fit in one answer
    if (op === 'runs') return db.sql\`SELECT matched, error, record_id, finished_at FROM core_rule_runs WHERE rule = \${id}\`
    if (op === 'rows') return db.sql\`SELECT rule, count(*) AS count FROM core_rule_runs WHERE error = \${value} GROUP BY rule\`
    if (op === 'find') return db.find(collection, { where, limit: 500 })
    if (op === 'enqueue') return jobs.enqueue(key, value)
    if (op === 'get') return kv.get(key)
    if (op === 'set') return kv.set(key, value)
    if (op === 'delete') return kv.delete(key)
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    allowSql(app)
    // The probe makes rules due, and each test starts the job itself
    removeSchedules(app)
    const code = join(app.dir, 'packages/core/server')
    const entry = join(code, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(code, 'probe.ts'), PROBE)
    const engine = join(code, 'internal/automation/engine.ts')
    const swap = (from: string, to: string) => {
        const text = readFileSync(engine, 'utf8')
        expect(text).toContain(from)
        writeFileSync(engine, text.replace(from, to))
    }
    // Each action of a run is a job, and these rules have many
    swap(
        '({ payload, job, db }) => runStep(payload, job.attempt, db, server)',
        `async ({ payload, job, db }) => {
            if ((await kv.get('no-steps')) === null) await runStep(payload, job.attempt, db, server)
        }`
    )
    swap(
        'notify: { notifyUsers, notifyAdministrators }',
        `notify: {
            notifyAdministrators,
            notifyUsers: async (...given) => {
                if ((await kv.get('no-notices')) !== null) throw new Error('no notices now')
                return notifyUsers(...given)
            },
        }`
    )
    server = await startWithJobs(() =>
        startWithLog(app.dir, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const probe = (args: Record<string, unknown>) =>
    boss.connection.call('core.probeSize', args) as Promise<unknown>
const find = (collection: string, where: object) =>
    probe({ op: 'find', collection, where }) as Promise<Row[]>
const runsOf = (id: string) => probe({ op: 'runs', id }) as Promise<Row[]>
const noticesOf = ({ id }: SignedInClient) =>
    find('core/notifications', {
        _and: [
            { user: { _eq: id } },
            { type: { _eq: 'automation_disabled' } },
            // That of a broken trigger has the same type
            { title: { _neq: 'Some rules do not run' } },
        ],
    })
/** Past the server: a call would also turn the rules of the person off, or end the sessions first. */
const setUser = (
    { id }: SignedInClient,
    set: { role: string; disabled: number; deleted: number }
) =>
    withDatabase(server, database =>
        database
            .prepare('UPDATE users SET role = ?, disabled = ?, deleted = ? WHERE id = ?')
            .run(set.role, set.disabled, set.deleted, id)
    )

/** Copies of a user, because a call for each one takes too long. */
function copyUser(id: string, count: number): string[] {
    const ids = Array.from({ length: count }, () => newId())
    withDatabase(server, database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM users WHERE false; BEGIN IMMEDIATE')
        database.prepare('INSERT INTO one SELECT * FROM users WHERE id = ?').run(id)
        for (const copy of ids) {
            database.prepare('UPDATE one SET id = ?').run(copy)
            database.exec('INSERT INTO users SELECT * FROM one')
        }
        database.exec('COMMIT')
    })
    return ids
}
const isOn = async (client: SignedInClient, id: string) =>
    (await rows(client, 'core/rules')).find(row => row.id === id)?.enabled

/** The smallest actions: they cost the most memory for each byte. */
const actions = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        uid: index.toString(36),
        ref: 'gadgets:note',
        params: {},
    }))
/** With almost as many values as a save takes. */
const manyValues = actions(RULE_LIMITS.actions).map(action => ({
    ...action,
    ref: 'gadgets:many',
    params: Object.fromEntries([...'abcdefghij'].map(key => [key, 'x'])),
}))
/** The characters of a long text or name: the other parts of a rule need the rest. */
const LONG = RULE_LIMITS.characters - 5_000
const longText = [{ uid: 'a', ref: 'core:notify', params: { title: 'x', body: 'x'.repeat(LONG) } }]
const ALWAYS = { match: 'all', groups: [] }
const NEVER = {
    match: 'all',
    groups: [{ match: 'all', conditions: [{ field: 'name', op: 'contains', value: 'never' }] }],
}
const MANY_CONDITIONS = {
    match: 'any',
    groups: [
        {
            match: 'any',
            conditions: Array.from({ length: 100 }, (_, index) => ({
                field: 'name',
                op: 'contains',
                value: index === 0 ? 'x' : 'y'.repeat(200),
            })),
        },
    ],
}
const DAILY = { trigger_ref: 'core:schedule', trigger_config: { cron: '0 0 1 1 *' } }

async function make(client: SignedInClient, values: object = {}) {
    const id = newId()
    await insert(client, 'core/rules', {
        id,
        name: 'a rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'gadgets:label-added',
        trigger_config: {},
        conditions: ALWAYS,
        actions: actions(1),
        ...values,
    })
    return id
}
/** A character that is not Latin makes each character of the text take two bytes in memory. */
const LARGE_TEXT = `漢${'x'.repeat(900_000)}`
/**
 * Two of these fill the memory of a call. One long text and not many small actions: the write that turns the rule off
 * copies each value in its hook, and on a slow machine its 100 ms ended for 5,000 actions (G120). The rule then stays on.
 */
const TOO_LARGE_PARTS = { value: 1, size: 2_400_000, text: LARGE_TEXT }
/** Past the save, which refuses it. */
async function makeTooLarge(
    client: SignedInClient,
    values: object = {},
    grown: { value?: number; size?: number | null; text?: string } = {}
) {
    const id = await make(client, values)
    await probe({ op: 'grow', id, ...TOO_LARGE_PARTS, ...grown })
    return id
}
async function makeMany(client: SignedInClient, count: number, values: object) {
    const ids: string[] = []
    for (let index = 0; index < count; index++) ids.push(await make(client, values))
    return ids
}

const belongsTo = (...people: { id: string }[]) =>
    probe({ op: 'set', key: 'owners', value: people.map(({ id }) => id) })
const addLabel = (name = 'x') =>
    insert(boss, 'core/labels', {
        id: newId(),
        name,
        color: 'red',
        // Each person can read it
        scope: 'shared',
    })
const startSchedules = () => probe({ op: 'enqueue', key: 'automation-schedules', value: {} })

/** A third of the time limit of a test. */
const SLOW_MS = 10_000

/**
 * The time at the end of each step of a test, printed only when the test fails or is slow. "for a schedule" with a long
 * text passed its limit one time, in a full run on a busy machine, and nothing told which step had taken the time.
 */
function stepLog() {
    const from = Date.now()
    const steps: string[] = []
    const mark = (step: string) => steps.push(`${Date.now() - from} ms: ${step}`)
    onTestFinished(({ task }) => {
        if (task.result?.state !== 'fail' && Date.now() - from < SLOW_MS) return
        const load = loadavg().map(Math.round).join(' ')
        process.stderr.write(`steps of "${task.name}", load ${load}:\n${steps.join('\n')}\n`)
    })
    return mark
}

let member: SignedInClient
let other: SignedInClient
beforeEach(async () => {
    // The rules of an earlier test stay, and the next events do not belong to their owners
    const keys = ['closed', 'no-steps', 'no-notices', 'stays-on', 'held', 'released', 'outcomes']
    for (const key of keys) await probe({ op: 'delete', key })
    member = await clients.signIn('member')
    other = await clients.signIn('member')
    await belongsTo(member, other)
})

// `settleJobs` fails for each job that waits for its next try, so the job of a red test would make all later tests red too
afterEach(async ({ task }) => {
    if (task.result?.state !== 'fail') return
    withDatabase(server, database => database.exec('DELETE FROM core_rules'))
    await probe({ op: 'delete', key: 'closed' })
    await probe({ op: 'set', key: 'released', value: true })
    await settleJobs(server, { expected: () => true, rounds: 400 })
}, 120_000)

const TOO_LARGE =
    'This rule is too large to run, so it is off now. Make it smaller, then turn it on again.'

/** Each of the rules is off, and its owner sees why. */
async function expectOff(ids: readonly string[]) {
    for (const id of ids) {
        expect(await find('core/rules', { id: { _eq: id } })).toMatchObject([{ enabled: false }])
        expect(await runsOf(id)).toMatchObject([
            { matched: 0, error: TOO_LARGE, record_id: null, finished_at: expect.any(Number) },
        ])
    }
}

/**
 * The most rules of one person for a trigger, and as many of another person. They do not fit in the memory of one job, or
 * in one read. They are copies, because a call for each one takes too long.
 */
async function makeTwoHundred(values: object) {
    const id = await make(member, values)
    const third = await clients.signIn('member')
    await belongsTo(member, third, other)
    const owners = [...Array(99).fill(member.id), ...Array(100).fill(third.id)]
    return [id, ...copyRule(server, id, owners)]
}

/** The largest rules that a save takes. */
const LARGE = [
    { what: 'many actions', values: { actions: manyValues } },
    { what: 'many conditions', values: { conditions: MANY_CONDITIONS } },
    { what: 'a long text', values: { actions: longText } },
    { what: 'a long name', values: { name: 'n'.repeat(LONG) } },
]

describe('large rules of a member do not stop the rules of another person', () => {
    beforeEach(async () => void (await probe({ op: 'set', key: 'no-steps', value: true })))

    test.each(LARGE)('for an event: $what', async ({ values }) => {
        const mine = await make(other)
        const large = await makeTwoHundred(values)
        for (let event = 1; event <= 3; event++) {
            await addLabel()
            await settleJobs(server)
            expect(await runsOf(mine)).toHaveLength(event)
        }
        // They are no fault of the member
        for (const id of large) expect(await runsOf(id)).toHaveLength(3)
    }, 120_000)

    test('for an event, when they do not match', async () => {
        const mine = await make(other)
        const values = { conditions: NEVER, actions: manyValues }
        const large = await makeTwoHundred(values)
        await addLabel()
        await settleJobs(server)
        for (const id of [...large, mine]) expect(await runsOf(id)).toHaveLength(1)
    }, 120_000)

    // A run with no match has no plan. Its name takes two bytes for each character
    test.each([
        ['nobody gets their names', 'gadgets:label-added', null],
        ['a package gets their names', 'gadgets:label-told', LONG],
    ])(
        'for an event, when they do not match and %s',
        async (_what, trigger_ref, told) => {
            const mine = await make(other, { trigger_ref })
            const values = { trigger_ref, conditions: NEVER, name: '漢'.repeat(LONG) }
            const large = await makeTwoHundred(values)
            await addLabel()
            await settleJobs(server)
            for (const id of [...large, mine]) expect(await runsOf(id)).toHaveLength(1)
            for (const id of large) {
                expect(await probe({ op: 'get', key: `told:${id}` })).toBe(told)
            }
        },
        120_000
    )

    test.each(LARGE)('for a schedule, also in the next minutes: $what', async ({ values }) => {
        const mine = await make(other, DAILY)
        const large = await makeTwoHundred({ ...DAILY, ...values, conditions: ALWAYS })
        for (let minute = 1; minute <= 3; minute++) {
            await probe({ op: 'due', ids: minute === 1 ? [...large, mine] : [mine] })
            await startSchedules()
            await settleJobs(server)
            expect(await runsOf(mine)).toHaveLength(minute)
        }
        for (const id of large) expect(await runsOf(id)).toHaveLength(1)
    }, 120_000)

    test.each(LARGE)('for an event that a package cannot answer: $what', async ({ values }) => {
        const mine = await make(other)
        await makeTwoHundred(values)
        await probe({ op: 'set', key: 'closed', value: true })
        await addLabel()
        await settleJobs(server, { expected: 'not now' })
        expect(await runsOf(mine)).toMatchObject([
            { error: 'The server could not find out if this event is for this rule.' },
        ])
    }, 120_000)
})

// `largest-rule.test.ts` runs a rule at this bound
test('the engine takes a larger rule than a save', () => {
    expect(LARGEST_SIZE).toBeLessThan(RULE_COST)
})

const failuresOf = async (id: string) => {
    const [rule] = await find('core/rules', { id: { _eq: id } })
    return { enabled: rule?.enabled, failed_runs: rule?.failed_runs }
}

// The engine blames the item, and not the rule, only for a large record. Such a record alone cannot end a call, as the
// read bound refuses a larger row. So the function of the package takes the memory for it. The records are there before
// the rule, and the test makes the jobs
test('20 large records at which the call runs out of memory do not turn off a rule that a save takes', async () => {
    const records: unknown[] = []
    for (let record = 0; record < 20; record++) records.push(await probe({ op: 'large label' }))
    await settleJobs(server)
    const triggerRef = 'gadgets:label-told'
    const id = await make(member, { trigger_ref: triggerRef })
    for (const record of records) {
        const payload: DispatchPayload = {
            triggerRef,
            changes: JSON.stringify([[record, null]]),
            facts: { collection: 'core/labels', operation: 'create', keys: ['name'] },
            depth: 0,
            sourceRule: null,
        }
        await probe({ op: 'enqueue', key: DISPATCH_JOB, value: payload })
    }
    await settleJobs(server, { expected: 'out_of_memory', rounds: 400 })
    const error =
        'The server could not run this rule for this item. The item can be too large. This does not count as a failure of the rule.'
    const refused = { matched: 0, error }
    expect(await runsOf(id)).toMatchObject(Array.from({ length: 20 }, () => refused))
    expect(await failuresOf(id)).toEqual({ enabled: true, failed_runs: 0 })
    await addLabel()
    await settleJobs(server)
    expect((await runsOf(id)).filter(({ matched }) => matched === 1)).toHaveLength(1)
}, 120_000)

test('a function of a package that hangs for a small record is a failure of the rule', async () => {
    const id = await make(member, { trigger_ref: 'gadgets:label-told' })
    await addLabel('hangs')
    await settleJobs(server, { rounds: 400 })
    const error = 'The server could not finish this rule in time.'
    expect(await runsOf(id)).toMatchObject([{ matched: 0, error }])
    expect(await failuresOf(id)).toEqual({ enabled: true, failed_runs: 1 })
}, 120_000)

test('an answer of `owners` that is no person takes the event from nobody', async () => {
    const mine = await make(other)
    await probe({ op: 'set', key: 'owners', value: [null, '', 'nobody', other.id] })
    await addLabel()
    await settleJobs(server)
    expect(await runsOf(mine)).toHaveLength(1)
})

describe('a rule that is too large to run', () => {
    const makeSome = async (client: SignedInClient, values: object = {}) => {
        const ids: string[] = []
        for (let index = 0; index < 5; index++) ids.push(await makeTooLarge(client, values))
        return ids
    }

    test('goes off alone for an event', async () => {
        const mine = await make(other)
        const large = await makeSome(member)
        for (let event = 1; event <= 2; event++) {
            await addLabel()
            await settleJobs(server)
            expect(await runsOf(mine)).toHaveLength(event)
        }
        await expectOff(large)
        expect(await noticesOf(member)).toHaveLength(5)
        expect(await noticesOf(other)).toEqual([])
    })

    test('shows nothing of its content outside the rule', async () => {
        const mark = 'content-of-a-large-rule'
        const condition = { field: 'name', op: 'contains', value: mark }
        const conditions = { match: 'any', groups: [{ match: 'all', conditions: [condition] }] }
        const id = await makeTooLarge(member, { name: 'the large one', conditions }, { text: mark })
        await addLabel()
        await settleJobs(server)
        await expectOff([id])
        const notices = await noticesOf(member)
        expect(notices).toMatchObject([{ body: expect.stringContaining('“the large one”') }])
        const runs = await find('core/rule_runs', { rule: { _eq: id } })
        expect(JSON.stringify([notices, runs])).not.toContain(mark)
        expect(logOf(app.dir)).toContain(id)
        expect(logOf(app.dir)).not.toContain(mark)
    })

    test('goes off alone for a schedule', async () => {
        const mine = await make(other, DAILY)
        const large = await makeSome(member, DAILY)
        await probe({ op: 'due', ids: [...large, mine] })
        await startSchedules()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff(large)
    })

    test.each([
        ['nobody knows its size', null],
        ['its size is one byte over the bound', RULE_COST + 1],
    ])('goes off alone when %s', async (_what, size) => {
        const mine = await make(other)
        const id = await makeTooLarge(member, {}, { size })
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff([id])
    })

    test('goes off alone for a schedule when nobody knows its size', async () => {
        const mine = await make(other, DAILY)
        const id = await makeTooLarge(member, DAILY, { size: null })
        await probe({ op: 'due', ids: [id, mine] })
        await startSchedules()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff([id])
    })

    test('starts no job when its owner is deleted, and stops no other rule', async () => {
        const mine = await make(other)
        const large = await makeSome(member)
        setUser(member, { role: 'member', disabled: 0, deleted: 1 })
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        for (const id of large) {
            expect(await runsOf(id)).toEqual([])
            // The mark of the job
            expect(await probe({ op: 'get', key: `automation.too-large:${id}` })).toBeNull()
        }
        expect(await noticesOf(member)).toEqual([])
    })

    test.each([
        ['disabled', { role: 'member', disabled: 1, deleted: 0 }],
        ['a guest', { role: 'guest', disabled: 0, deleted: 0 }],
    ])('goes off alone when its owner is %s now', async (_what, value) => {
        const mine = await make(other)
        const large = await makeSome(member)
        setUser(member, value)
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff(large)
    })

    test('goes off alone when it is of the organization and its owner is no admin now', async () => {
        const admin = await clients.signIn('admin')
        const mine = await make(other)
        const large = await makeSome(admin, { scope: 'org' })
        setUser(admin, { role: 'member', disabled: 0, deleted: 0 })
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff(large)
        // Its owner cannot turn it on again
        expect(await noticesOf(admin)).toEqual([])
        expect(await noticesOf(boss)).toHaveLength(5)
    })

    test('runs again after its owner makes it smaller, and can be deleted', async () => {
        const id = await makeTooLarge(member)
        await addLabel()
        await settleJobs(server)
        await expectOff([id])
        await update(member, 'core/rules', id, { actions: actions(1) })
        await update(member, 'core/rules', id, { enabled: true })
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(id)).toHaveLength(2)
        // A second time in the same hour
        await probe({ op: 'grow', id, ...TOO_LARGE_PARTS })
        await addLabel()
        await settleJobs(server)
        expect(await isOn(member, id)).toBe(false)
        expect(await noticesOf(member)).toHaveLength(2)
        await remove(member, 'core/rules', id)
        expect(await isOn(member, id)).toBeUndefined()
    })

    // Such as a rule whose values take more than the time of the hook (G120)
    test('tells its owner also when the server cannot turn it off', async () => {
        const mine = await make(other)
        const id = await makeTooLarge(member)
        await probe({ op: 'set', key: 'stays-on', value: true })
        for (let event = 1; event <= 2; event++) {
            await addLabel()
            // At each try but the last one, which only says it
            await settleJobs(server, { expected: 'could not do this write' })
            expect(await runsOf(mine)).toHaveLength(event)
        }
        expect(await isOn(member, id)).toBe(true)
        expect(await runsOf(id)).toHaveLength(1)
        expect(await noticesOf(member)).toHaveLength(1)
        await probe({ op: 'delete', key: 'stays-on' })
        await update(member, 'core/rules', id, { actions: actions(1) })
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(id)).toHaveLength(2)
    })

    test('goes off also when its owner cannot be told, and the log says it', async () => {
        const id = await makeTooLarge(member)
        await probe({ op: 'set', key: 'no-notices', value: true })
        await addLabel()
        await settleJobs(server, { expected: 'no notices now' })
        await expectOff([id])
        expect(await noticesOf(member)).toEqual([])
        expect(logOf(app.dir)).toContain('nobody was told that a rule is too large')
    })

    test('does not stop the writes of another person', async () => {
        const id = await makeTooLarge(member, {}, { value: 100_000, text: '' })
        // Another person writes. It fails when the hooks of this write need time for the rule of the member
        await addLabel()
        // Past the server, because this is only the clean-up. The hook of a delete gets the full rule, and on a slow machine
        // its 100 ms end before so many actions are copied into it (G120)
        withDatabase(server, database =>
            database.prepare('DELETE FROM core_rules WHERE id = ?').run(id)
        )
        await settleJobs(server)
    }, 120_000)
})

/** Past the save. */
describe('rules with a long text do not stop the rule of another person', () => {
    const withText = (characters: number) => {
        const body = `漢${'x'.repeat(characters)}`
        return [{ uid: 'a', ref: 'core:notify', params: { title: 'x', body } }]
    }
    const makeLarge = async (
        count: number,
        size: number | null,
        values: object,
        largeActions = withText(900_000)
    ) => {
        const ids = await makeMany(member, count, values)
        withDatabase(server, database => {
            const set = database.prepare('UPDATE core_rules SET actions = ?, size = ? WHERE id = ?')
            for (const id of ids) set.run(JSON.stringify(largeActions), size, id)
        })
        return ids
    }
    const makeThree = (values: object = {}) => makeLarge(3, null, values)

    // Each one can run alone. The plans of all of them do not fit in the memory of one job
    test('for an event, when the server knows their size and there are forty', async () => {
        await probe({ op: 'set', key: 'no-steps', value: true })
        const mine = await make(other)
        const largest = withText(300_000)
        const size = sizeOfRule({ name: 'a rule', conditions: ALWAYS, actions: largest })
        expect(size).toBeLessThan(RULE_COST)
        expect(40 * size).toBeGreaterThan(CALL_MEMORY * 1024 * 1024)
        const large = await makeLarge(40, size, {}, largest)
        await addLabel()
        await settleJobs(server)
        for (const id of [mine, ...large]) {
            expect(await runsOf(id)).toMatchObject([{ matched: 1, error: null }])
        }
    })

    // A plan cannot hold it, and a failure of it must not write it with the runs of the others
    test('for an event, when each one is larger than a plan', async () => {
        const mine = await make(other)
        const actions = withText(900_000)
        const size = sizeOfRule({ name: 'a rule', conditions: ALWAYS, actions })
        const large = await makeLarge(3, size, {}, actions)
        await addLabel()
        await settleJobs(server)
        expect(await runsOf(mine)).toHaveLength(1)
        await expectOff(large)
    })

    test('for an event', async () => {
        const mine = await make(other)
        const large = await makeThree()
        for (let event = 1; event <= 2; event++) {
            await addLabel()
            await settleJobs(server)
            expect(await runsOf(mine)).toHaveLength(event)
        }
        await expectOff(large)
    })

    test('for a schedule', async () => {
        const mark = stepLog()
        const mine = await make(other, DAILY)
        const large = await makeThree(DAILY)
        mark('the rules are made')
        for (let time = 1; time <= 2; time++) {
            await probe({ op: 'due', ids: [...large, mine] })
            mark(`time ${time}: the rules are due`)
            await startSchedules()
            mark(`time ${time}: the job of the schedules is in the queue`)
            await settleJobs(server, { onStep: mark })
            mark(`time ${time}: the jobs settled`)
            expect(await runsOf(mine)).toHaveLength(time)
        }
        mark('the runs are as expected')
        await expectOff(large)
        mark('each large rule is off')
    })

    // It reads no full rule, so each one has the error of the event
    test('for an event that a package cannot answer', async () => {
        const mine = await make(other)
        const large = await makeThree()
        await probe({ op: 'set', key: 'closed', value: true })
        await addLabel()
        await settleJobs(server, { expected: 'not now' })
        for (const id of [mine, ...large]) {
            expect(await runsOf(id)).toMatchObject([
                { error: 'The server could not find out if this event is for this rule.' },
            ])
        }
    })
})

test('an action at work reads nothing more after the delete of its owner', async () => {
    const id = await make(member, { actions: [{ uid: 'a', ref: 'gadgets:read-late', params: {} }] })
    await addLabel()
    await untilPasses(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true))
    member.connection.close()
    // A test before can have moved the clock of the server past the end of the session
    boss = await clients.signInAgain(boss)
    const answer = await boss.fetch(`/api/auth/admin/users/${member.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    expect(answer.status).toBe(200)
    await probe({ op: 'set', key: 'released', value: true })
    await settleJobs(server)
    const refused = 'The author of this rule cannot use rules any more.'
    expect(await probe({ op: 'get', key: 'outcomes' })).toEqual({
        get: refused,
        find: refused,
        files: refused,
        // Only the values of the plan
        row: 'a value',
    })
    expect(await runsOf(id)).toHaveLength(1)
})

test('more rules of a person than a save permits do not stop the event for the others', async () => {
    const mine = await make(other)
    const [id = ''] = await makeMany(member, 1, {})
    copyRule(server, id, Array(1_100).fill(member.id))
    await probe({ op: 'set', key: 'no-steps', value: true })
    await addLabel()
    await settleJobs(server, { rounds: 400 })
    expect(await runsOf(mine)).toHaveLength(1)
}, 120_000)

// The step log is a diagnosis: this test passed its limit one time in CI, and nothing told where the time went
test('each rule of 500 people has one error for an event that a package cannot answer', async () => {
    const mark = stepLog()
    const id = await make(member)
    const people = copyUser(member.id, 500)
    mark('the users are there')
    const ids = copyRule(
        server,
        id,
        people.flatMap(owner => Array<string>(10).fill(owner))
    )
    mark(`${ids.length} rules are there`)
    await belongsTo(...people.map(id => ({ id })))
    await probe({ op: 'set', key: 'closed', value: true })
    await probe({ op: 'delete', key: 'asked' })
    await addLabel()
    mark('the event is there')
    const markProgress = () => {
        const progress = withDatabase(server, database => ({
            rows: database.prepare('SELECT count(*) n FROM core_rule_runs').get(),
            jobs: database
                .prepare(
                    'SELECT name, state, attempts, count(*) n FROM _jobs GROUP BY name, state, attempts'
                )
                .all(),
        }))
        mark(JSON.stringify(progress))
    }
    const progressLog = setInterval(markProgress, SLOW_MS)
    onTestFinished(() => clearInterval(progressLog))
    await settleJobs(server, { expected: 'not now', rounds: 400, onStep: mark })
    markProgress()
    const error = 'The server could not find out if this event is for this rule.'
    const found = (await probe({ op: 'rows', value: error })) as { rule: string; count: number }[]
    const counts = new Map(found.map(({ rule, count }) => [rule, count]))
    expect(ids.filter(id => counts.get(id) !== 1)).toEqual([])
    // Many jobs, and one question to the package
    expect(await probe({ op: 'get', key: 'asked' })).toBe(1)
    mark('the checks are done')
}, 300_000)
