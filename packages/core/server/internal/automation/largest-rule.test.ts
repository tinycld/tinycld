import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    remove,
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
import { linesOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import {
    countOf,
    LARGEST_SIZE,
    problemOfSize,
    RULE_LIMITS,
    sizeOfRule,
} from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// The largest rule that a save takes, on a server whose hooks have a third of the CPU time of a real one. So each write
// here has a margin of three on the machine that runs the test, also on the CI. A rule above the limits comes only from
// raw SQL.

const HOOK_LIMIT_MS = 33

// Each action with params that it declares: a save refuses each other one
const PARAMS = Array.from({ length: 21 }, (_, index) => `p${index}`)
const PROBE = `
import { db, hooks, jobs, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { startRun } from '@tinycld/core/server/internal/automation/engine'

const params = ${JSON.stringify(PARAMS)}.map(key => ({ key, type: 'text' }))
params.push({ key: 'secret', type: 'text', secret: true })
provideAutomation(
    'gadgets',
    {
        triggers: [{ id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: ['name', 'user'] }],
        actions: [{ id: 'note', label: 'Note', kind: 'native', params }],
    },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': { fields: { name: { type: 'text' }, user: { type: 'relation', target: 'users' } } },
            users: { fields: { name: { type: 'text' } } },
        },
        actions: { note: { run: async () => void (await kv.set('acted', true)) } },
    }
)

// Not on the rules: one more hook there would take time from each write of the other tests
hooks.before('core/labels', 'create', ({ record }) => {
    while (record.name === 'endless') {}
})

rpc.define('core.probeLargest', async ({ op, collection, where, id, set, key, value, request, count, size }, ctx) => {
    const { db } = ctx.admin
    if (op === 'find') return db.find(collection, { where })
    if (op === 'update') return db.update('core/rules', id, set).then(() => 'written', error => error.reason ?? String(error))
    if (op === 'fill') return void (await db.sql\`
        UPDATE core_rules SET size = \${size}, actions = (
            WITH RECURSIVE action(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM action WHERE n < \${count})
            SELECT json_group_array(json_object('uid', '' || n, 'ref', 'gadgets:note', 'params', json_object('p0', 'x')))
            FROM action
        ) WHERE id = \${id}\`)
    if (op === 'state') return db.sql\`SELECT owner, enabled = 1 AS is_on, size, _version FROM core_rules WHERE id = \${id}\`
    if (op === 'on') return void (await db.sql\`UPDATE core_rules SET enabled = 1, next_run_at = 1 WHERE id = \${id}\`)
    if (op === 'label') return db.create('core/labels', { name: 'a label', color: 'red', scope: 'personal', user: value })
    if (op === 'endless') {
        const label = { name: 'endless', color: 'red', scope: 'personal', user: ctx.user.id }
        return db.create('core/labels', label).then(() => 'written', error => error.code)
    }
    if (op === 'enqueue') return jobs.enqueue(key, value)
    if (op === 'start') return db.transaction(tx => startRun(tx, request))
    if (op === 'get') return kv.get(key)
    if (op === 'delete') return kv.delete(key)
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let logs: string

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    allowSql(app)
    // The test of the schedule starts the job itself
    removeSchedules(app)
    const directory = join(app.dir, 'packages/core/server')
    const entry = join(directory, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(directory, 'probe.ts'), PROBE)
    // Beside the app, so `app.remove()` removes the log too
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    vi.stubEnv('FERROBASE_SERVER_CODE_HOOK_LIMIT_MS', String(HOOK_LIMIT_MS))
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    vi.unstubAllEnvs()
    clients?.close()
    await server?.stop()
    app?.remove()
})

const probe = (args: Record<string, unknown>) =>
    boss.connection.call('core.probeLargest', args) as Promise<unknown>
const find = (collection: string, where: object) =>
    probe({ op: 'find', collection, where }) as Promise<Row[]>
async function ruleOf(id: string) {
    const [row] = await find('core/rules', { id: { _eq: id } })
    if (row === undefined) throw new Error(`no rule ${id}`)
    return row
}

/** Without the actions: those of a rule above the limits do not fit in the memory of a function. */
async function stateOf(id: string) {
    const [state] = (await probe({ op: 'state', id })) as {
        owner: string
        is_on: number
        size: number | null
        _version: number
    }[]
    return state
}

const PERSONAL = { scope: 'personal' }
const SMALL = [{ uid: 'a', ref: 'gadgets:note', params: { p0: 'x' } }]

const ruleWith = (owner: string, values: Row = {}) => ({
    id: newId(),
    name: 'r',
    scope: 'org',
    owner,
    trigger_ref: 'core:manual',
    trigger_config: {},
    conditions: { match: 'all', groups: [] },
    actions: SMALL,
    ...values,
})

/**
 * Runs writes whose hooks must all end in time. After `hook_timeout`, the client sends a write again for 31 s and says
 * nothing (G127), and a job starts again too. So a write that passes at a second try looks like a good one. The log
 * tells it, and at once.
 */
async function inTime<T>(run: () => Promise<T>): Promise<T> {
    const timeouts = () => linesOf(logs, 'hook_timeout')
    const before = timeouts().length
    const checkLog = () => expect(timeouts().slice(before), 'a hook ran out of time').toEqual([])
    let isDone = false
    const watch = async () => {
        while (!isDone) {
            checkLog()
            await setTimeout(25)
        }
    }
    const running = withLog(server, run).finally(() => {
        isDone = true
    })
    const [result] = await Promise.all([running, watch()])
    checkLog()
    return result
}

async function make(client: SignedInClient, values: Row = {}) {
    const row = ruleWith(client.id, values)
    await inTime(() => insert(client, 'core/rules', row))
    return row.id
}

/** As long as the mark that the rule holds in place of a secret. */
const secretOf = (character: string) => character.repeat(SAVED_SECRET.length)

/**
 * At each of the limits at one time, with a secret in each action. Another `mark` gives each action another uid. `others`
 * are the other values of the rule.
 */
function largestActions(
    secret: string,
    { mark = 'u', others = {} }: { mark?: string; others?: Row } = {}
) {
    const { actions: count, values, characters } = RULE_LIMITS
    const actions = Array.from({ length: count }, (_, index) => ({
        uid: `${mark}${index}`,
        ref: 'gadgets:note',
        params: { secret } as Record<string, string>,
    }))
    const partsOf = (rule: ReturnType<typeof ruleWith>) =>
        [rule.trigger_config, rule.conditions, rule.actions] as const
    let left = values - countOf(...partsOf(ruleWith('', { ...others, actions }))).values
    for (const param of PARAMS) {
        for (const { params } of actions) if (left-- > 0) params[param] = ''
    }
    const full = ruleWith('', { ...others, actions })
    const length = JSON.stringify([full.name, ...partsOf(full)]).length
    const [first] = actions
    if (first) first.params.p0 = 'x'.repeat(characters - length)
    return actions
}
const LARGEST = largestActions(secretOf('s'))

async function removeUser({ id, connection }: SignedInClient, to?: SignedInClient) {
    // The end of the session is an error of an open connection
    connection.close()
    const query = to ? `?transferTo=${to.id}` : ''
    const answer = await withLog(server, async () => {
        const given = await boss.fetch(`/api/auth/admin/users/${id}${query}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        const body = await given.json()
        expect(given.status, JSON.stringify(body)).toBe(200)
        return body
    })
    return answer.packages.core
}

// Else a change of the name of the line would make `inTime` pass each write. Server code does the write, because the
// client would send it again. `inTime` counts only the lines of its own writes, so the other tests do not see this one
test('`inTime` sees a hook that runs out of time', async () => {
    const linesOfLabels = () => linesOf(logs, 'hook_timeout', 'collection="core/labels"')
    expect(linesOfLabels()).toEqual([])
    let answer: unknown
    const write = async () => {
        answer = await probe({ op: 'endless' })
    }
    await expect(inTime(write)).rejects.toThrow('a hook ran out of time')
    await expect.poll(() => answer).toBe('hook_timeout')
    expect(linesOfLabels()).toHaveLength(1)
    await inTime(() => probe({ op: 'label', value: boss.id }))
})

test('the rule of these tests is at each limit', () => {
    const rule = ruleWith('', { actions: LARGEST })
    expect(problemOfSize(rule)).toBeNull()
    expect(sizeOfRule(rule)).toBe(LARGEST_SIZE - 2 * countOfMarks(rule))
})

/** The characters of the JSON that are in no text and no key. */
function countOfMarks({ name, trigger_config, conditions, actions }: ReturnType<typeof ruleWith>) {
    const parts = [name, trigger_config, conditions, actions]
    return JSON.stringify(parts).length - countOf(...parts).characters
}

describe('the largest rule', () => {
    const secretsOf = async (id: string) =>
        (await find('core/rule_secrets', { rule: { _eq: id } })).map(({ value }) => value)
    const eachHas = (secret: string) => LARGEST.map(() => secret)

    test('can be saved, changed, renamed, and turned off and on', async () => {
        const id = await make(boss, { actions: LARGEST })
        const { size } = await ruleOf(id)
        expect(size).toBe(sizeOfRule(ruleWith('', { actions: LARGEST })))
        expect(await secretsOf(id)).toEqual(eachHas(secretOf('s')))
        await inTime(async () => {
            await update(boss, 'core/rules', id, { enabled: false })
            await update(boss, 'core/rules', id, { enabled: true })
            await update(boss, 'core/rules', id, { name: 'q' })
            await update(boss, 'core/rules', id, { actions: largestActions(secretOf('t')) })
        })
        expect(await ruleOf(id)).toMatchObject({ name: 'q', enabled: true, size })
        expect(await secretsOf(id)).toEqual(eachHas(secretOf('t')))
        const kept = largestActions(SAVED_SECRET).slice(1)
        await inTime(() => update(boss, 'core/rules', id, { actions: kept }))
        expect((await ruleOf(id)).size).toBeLessThan(size as number)
        expect(await secretsOf(id)).toHaveLength(kept.length)
    })

    // The most expensive save: each secret goes, and each action brings another one
    test('can get a new uid in each action, with one write for each secret', async () => {
        const id = await make(boss, { actions: LARGEST })
        const idsOf = async () =>
            (await find('core/rule_secrets', { rule: { _eq: id } })).map(row => row.id).sort()
        const before = await idsOf()
        const actions = largestActions(secretOf('n'), { mark: 'n' })
        await inTime(() => update(boss, 'core/rules', id, { actions }))
        expect(await secretsOf(id)).toEqual(eachHas(secretOf('n')))
        // Each row has another secret now. New rows would be a create and a delete for each
        expect(await idsOf()).toEqual(before)
    })

    // Else the rule is saved, and the next save of it is refused
    test('has no secret that is shorter than its mark', async () => {
        const [first, ...others] = LARGEST
        const actions = [{ ...first, params: { ...first?.params, secret: 's' } }, ...others]
        const { name, trigger_config, conditions } = ruleWith('')
        const free = SAVED_SECRET.length - 1
        // At the limit with the short secret, and above it with the mark
        const long = `${name}${'x'.repeat(free)}`
        expect(problemOfSize({ name: long, trigger_config, conditions, actions })).toBeNull()
        await expect(
            insert(boss, 'core/rules', ruleWith(boss.id, { name: long, actions }))
        ).rejects.toMatchObject({ reason: 'too_large' })
        const id = await make(boss, { actions })
        await inTime(() => update(boss, 'core/rules', id, { name: 'q' }))
    })

    test.each<[string, Row]>([
        ['config', { trigger_config: { cron: '' } }],
        [
            'conditions',
            { conditions: { match: 'all', groups: [{ match: 'all', conditions: [] }] } },
        ],
        ['name', { name: 'rr' }],
    ])('takes no larger %s', async (_what, values) => {
        const id = await make(boss, { actions: LARGEST })
        await expect(update(boss, 'core/rules', id, values)).rejects.toMatchObject({
            reason: 'too_large',
        })
    })

    test.each([
        ['an event', { trigger_ref: 'gadgets:label-added' }],
        ['a schedule', { trigger_ref: 'core:schedule', trigger_config: { cron: '0 0 1 1 *' } }],
    ])(
        'runs all its actions for %s',
        async (what, trigger) => {
            const member = await clients.signIn('member')
            const values = { ...PERSONAL, ...trigger }
            const actions = largestActions(secretOf('s'), { others: values })
            expect(problemOfSize(ruleWith('', { ...values, actions }))).toBeNull()
            const id = await make(member, { ...values, actions })
            if (what === 'an event') {
                await probe({ op: 'label', value: member.id })
            } else {
                await probe({ op: 'on', id })
                await probe({ op: 'enqueue', key: 'automation-schedules', value: {} })
            }
            await settleJobs(server, { rounds: 400 })
            const [run, ...more] = await find('core/rule_runs', { rule: { _eq: id } })
            expect(more).toEqual([])
            expect(run).toMatchObject({
                matched: true,
                error: null,
                finished_at: expect.any(Number),
            })
            const { results } = run as { results: { status: string }[] }
            expect(results.map(({ status }) => status)).toEqual(actions.map(() => 'ok'))
        },
        120_000
    )

    test('goes off after its owner is deleted', async () => {
        const leaver = await clients.signIn('admin')
        const id = await make(leaver, { ...PERSONAL, actions: LARGEST })
        await inTime(async () => {
            expect(await removeUser(leaver)).toMatchObject({ personalRulesStopped: 1 })
            await settleJobs(server)
        })
        expect(await ruleOf(id)).toMatchObject({ enabled: false })
    })
})

const [firstAction = { uid: '0', ref: '', params: {} }, ...otherActions] = LARGEST
const { p0 = '' } = firstAction.params
const TOO_LONG = 'has 65,537 characters in all its texts together. A rule has at most 65,536.'
const TOO_LARGE: [string, Row][] = [
    [
        'has 101 actions. A rule has at most 100.',
        { actions: [...LARGEST, { uid: 'z', ref: 'gadgets:note', params: {} }] },
    ],
    [
        'has 1,501 values in its trigger, conditions and actions. A rule has at most 1,500.',
        { trigger_config: { cron: '' }, actions: LARGEST },
    ],
    [
        TOO_LONG,
        {
            actions: [
                { ...firstAction, params: { ...firstAction.params, p0: `${p0}x` } },
                ...otherActions,
            ],
        },
    ],
    [TOO_LONG, { name: 'rr', actions: LARGEST }],
]

test.each(
    TOO_LARGE
)('a save above a limit is refused, and the text says: %s', async (text, values) => {
    const refused = { reason: 'too_large', message: expect.stringContaining(text) }
    await expect(insert(boss, 'core/rules', ruleWith(boss.id, values))).rejects.toMatchObject(
        refused
    )
    const id = await make(boss)
    await expect(update(boss, 'core/rules', id, values)).rejects.toMatchObject(refused)
    // Also of server code
    expect(await probe({ op: 'update', id, set: values })).toBe('too_large')
    expect(await ruleOf(id)).toMatchObject({ name: 'r', actions: SMALL })
})

test('a client cannot set the size', async () => {
    const id = await make(boss, { size: 1 })
    const { size } = await ruleOf(id)
    expect(size).toBe(sizeOfRule(ruleWith('')))
    await update(boss, 'core/rules', id, { size: 1 })
    expect((await ruleOf(id)).size).toBe(size)
    await update(boss, 'core/rules', id, { size: 1, name: 'longer' })
    expect((await ruleOf(id)).size).toBe(sizeOfRule(ruleWith('', { name: 'longer' })))
})

test('the size does not tell how long a secret is', async () => {
    const sizeWith = async (secret: string) => {
        const params = { url: 'https://example.org', secret }
        const id = await make(boss, { actions: [{ uid: 'a', ref: 'core:post-webhook', params }] })
        return (await ruleOf(id)).size
    }
    expect(await sizeWith('s')).toBe(await sizeWith('a much longer secret'))
})

describe('a rule above the limits', () => {
    const SIZE = LARGEST_SIZE + 1
    const ON_LABEL = { trigger_ref: 'gadgets:label-added' }
    const DAILY = { trigger_ref: 'core:schedule', trigger_config: { cron: '0 0 1 1 *' } }
    /** So many actions that one write needs more than the time of a hook here. */
    const VERY_MANY = 18_000
    /** So few that Ferrobase can copy the row in the time of a hook here. */
    const ABOVE = RULE_LIMITS.actions + 1
    async function makeAbove(
        client: SignedInClient,
        values: Row = {},
        { count = VERY_MANY, size = SIZE }: { count?: number; size?: number | null } = {}
    ) {
        const id = await make(client, values)
        await withLog(server, () => probe({ op: 'fill', id, count, size }))
        return id
    }

    // Raw SQL can leave the size out
    test.each([
        SIZE,
        null,
    ])('of a person who is deleted stays, and the clean-up ends, with the size %s', async size => {
        const leaver = await clients.signIn('admin')
        const small = [await make(leaver, PERSONAL), await make(leaver, PERSONAL)]
        const id = await makeAbove(leaver, PERSONAL, { size })
        const before = await stateOf(id)
        expect(before).toMatchObject({ is_on: 1, size })
        expect(await removeUser(leaver)).toMatchObject({ personalRulesStopped: 3 })
        await settleJobs(server)
        for (const other of small) expect(await ruleOf(other)).toMatchObject({ enabled: false })
        expect(await stateOf(id)).toEqual(before)
        const lines = linesOf(logs, 'automation.deleted_owner', id)
        expect(lines).toHaveLength(1)
        expect(lines[0]).toContain(String(size))
        expect(await probe({ op: 'get', key: `automation.deleted-owner-done:${leaver.id}` })).toBe(
            true
        )
    })

    test.each([
        ['not known', null],
        ['known', SIZE],
    ])('cannot be turned on, and the text says why, when its size is %s', async (_what, size) => {
        const id = await make(boss, { enabled: false })
        await probe({ op: 'fill', id, count: ABOVE, size })
        const refused = {
            reason: 'too_large',
            message: expect.stringContaining(
                `This rule has ${ABOVE} actions. A rule has at most ${RULE_LIMITS.actions}.`
            ),
        }
        await withLog(server, () =>
            expect(update(boss, 'core/rules', id, { enabled: true })).rejects.toMatchObject(refused)
        )
        expect(await stateOf(id)).toMatchObject({ is_on: 0 })
        // One save can make it smaller and turn it on
        await update(boss, 'core/rules', id, { enabled: true, actions: SMALL })
        expect(await ruleOf(id)).toMatchObject({ enabled: true, actions: SMALL })
        await probe({ op: 'fill', id, count: ABOVE, size })
        await update(boss, 'core/rules', id, { enabled: false })
        await remove(boss, 'core/rules', id)
        expect(await stateOf(id)).toBeUndefined()
    })

    const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'
    const NOT_ADMIN =
        'The author of this rule is not an admin any more. An admin must save it again.'
    test.each([
        ['personal', NOT_ACTIVE],
        ['org', NOT_ADMIN],
    ])('never runs after the delete of its owner: %s', async (scope, error) => {
        // The rules of other tests act
        await probe({ op: 'delete', key: 'acted' })
        const leaver = await clients.signIn('admin')
        // So few that a job can read the rule and write its next time: then only `ruleActor` stops it
        const few = { count: 5 * RULE_LIMITS.actions }
        const ids = {
            event: await makeAbove(leaver, { scope, ...ON_LABEL }, few),
            schedule: await makeAbove(leaver, { scope, ...DAILY }, few),
            hand: await makeAbove(leaver, { scope }, few),
        }
        await removeUser(leaver)
        await settleJobs(server)
        // The one of the organization is off now
        for (const id of Object.values(ids)) await probe({ op: 'on', id })
        await probe({ op: 'label', value: leaver.id })
        await probe({ op: 'enqueue', key: 'automation-schedules', value: {} })
        const request = { ruleId: ids.hand, record: null, depth: 0, evenIfOff: false }
        await probe({ op: 'start', request })
        await settleJobs(server)
        const runsOf = (id: string) => find('core/rule_runs', { rule: { _eq: id } })
        const refused = { matched: false, error, results: [], run_plan: null }
        for (const id of Object.values(ids)) expect(await runsOf(id)).toMatchObject([refused])
        expect(await probe({ op: 'get', key: 'acted' })).toBeNull()
        for (const id of Object.values(ids)) await remove(boss, 'core/rules', id).catch(() => {})
    })

    // The writes of an offboard have no limit for one hook: they are in the 5 s of all offboard hooks, and
    // `offboardDeadline` ends them before that with a reason
    test.each([
        true,
        false,
    ])('of the organization does not stop the delete, with a new owner: %s', async hasHeir => {
        const leaver = await clients.signIn('admin')
        const heir = hasHeir ? await clients.signIn('admin') : undefined
        const id = await makeAbove(leaver)
        const counts = await removeUser(leaver, heir)
        expect(counts).toMatchObject(hasHeir ? { orgRulesMoved: 1 } : { orgRulesOff: 1 })
        const owner = heir?.id ?? leaver.id
        expect(await stateOf(id)).toMatchObject({ owner, is_on: hasHeir ? 1 : 0, size: SIZE })
    })
})
