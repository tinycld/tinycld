import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { OFFBOARD_LIMITS, RULES_OF_PERSON } from '@tinycld/core/server/internal/automation/limits'
import { RULE_OFF } from '@tinycld/core/server/internal/automation/runs'
import { copyRule, numbersOfRules } from '@tinycld/core/server/internal/automation/test-rule-rows'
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
    changeCore,
    makeScratchApp,
    removeSchedules,
    type ScratchApp,
    setOffboardClock,
} from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
    untilPasses,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// No client reads a secret or the personal rule of another user, and no package can import the engine. So the server code
// of core in the copy of the app does these, and registers a fictional package.
const PROBE = `
import { db, hooks, jobs, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { startRun } from '@tinycld/core/server/internal/automation/engine'

const note = async ({ owner, rule }) => kv.set('acted', [...((await kv.get('acted')) ?? []), rule.id + ' as ' + owner.id])

provideAutomation(
    'gadgets',
    {
        triggers: [{ id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: ['name', 'user'] }],
        actions: [
            { id: 'note', label: 'Note', kind: 'native' },
            { id: 'late', label: 'Late', kind: 'native' },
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
            },
        },
        actions: {
            note: { run: note },
            late: {
                run: async ctx => {
                    await kv.set('held', true)
                    while ((await kv.get('released')) === null) ctx.signal.throwIfAborted()
                    await ctx.write(tx => tx.create('core/labels', { name: 'too late', color: 'red', scope: 'personal', user: ctx.owner.id }))
                },
            },
        },
    }
)

hooks.before('core/rules', 'update', async ({ record }) => {
    if ((await kv.get('stuck')) === record.id) throw new Error('the rule is stuck')
})

jobs.define('probe-update', async ({ payload: { id, set, as }, db }) => {
    const writer = as ? db.as(as) : db
    const answer = await writer.update('core/rules', id, set).then(() => 'written', error => error.reason ?? String(error))
    await kv.set('answer', answer)
})

// The hook of widgets reads the two ids in the name, and writes as the user of the label
jobs.define('probe-give', async ({ payload: { id, owner, as }, db }) => {
    const row = { name: id + ' ' + owner, color: 'give', scope: as ? 'personal' : 'shared', user: as }
    const answer = await db.create('core/labels', row).then(() => 'written', error => error.reason ?? String(error))
    await kv.set('answer', answer)
})

rpc.define('core.probeOffboard', async ({ op, collection, where, id, set, as, key, value, request, give }, ctx) => {
    if (op === 'give') return jobs.enqueue('probe-give', give)
    const db = ctx.admin.db
    if (op === 'find') return db.find(collection, { where })
    if (op === 'left') return db.transaction(async tx => {
        await tx.sql\`UPDATE core_rules SET enabled = 1, next_run_at = 1 WHERE id = \${id}\`
        // A rule of the organization keeps its own
        const found = await tx.find('core/rule_secrets', { where: { rule: { _eq: id } } })
        if (found.length === 0) await tx.create('core/rule_secrets', { rule: id, action_uid: 'a', value: 's3cret' })
    })
    if (op === 'label') return db.create('core/labels', { name: 'a label', color: 'red', scope: 'personal', user: value })
    if (op === 'rename') return void (await db.update('users', id, { name: value }))
    if (op === 'enqueue') return jobs.enqueue(key, value)
    if (op === 'admin') return void (await db.update('core/rules', id, set))
    if (op === 'job') return jobs.enqueue('probe-update', { id, set, as })
    if (op === 'get') return kv.get(key)
    if (op === 'set') return kv.set(key, value)
    if (op === 'delete') return kv.delete(key)
    if (op === 'start') return db.transaction(tx => startRun(tx, request))
})
`
// Another part of the delete. It runs after core
const WIDGETS = `
import { hooks, reject } from 'ferrobase:server'

hooks.offboard(async ({ to, options, db }) => {
    if (options.fail) throw reject('no', 'No.')
    if (options.take) await db.update('core/rules', options.take, { owner: to.id })
})

hooks.before('core/labels', 'create', async ({ record, db }) => {
    if (record.color !== 'give') return
    const [id, owner] = record.name.split(' ')
    const writer = record.user ? db.as({ id: record.user, role: 'owner' }) : db
    await writer.update('core/rules', id, { owner })
})
`

/** The write of a rule with this name in a delete uses half of the time of core, on the clock of the copy. */
const SLOW = 'slow'
const SLOW_WRITES = `
import { hooks, log } from 'ferrobase:server'

hooks.before('core/rules', 'update', ({ record, origin }) => {
    if (origin !== 'hook' || record.name !== '${SLOW}') return
    log.warn('gadgets.slow', record.id)
    pass(3_500 / 2)
})
`

/** `OFFBOARD_LIMITS.org` in the copy of the app. It is one more than the 1,000 groups of one aggregate. */
const MOST_ORG = 1_001
/**
 * `OFFBOARD_LIMITS.size` and `writes.maxChangeBytes` are a quarter of their values here, so the first is as far below the
 * second as in the product. With the full sizes the hooks need about 2 of their 5 s on an M4 Pro, so a slow computer
 * needs more than 5 s. The product refuses such a delete after 3.5 s with a text, but here its clock stands
 * (`setOffboardClock`).
 */
const PART_OF_SIZE = 4
const MOST_SIZE = OFFBOARD_LIMITS.size / PART_OF_SIZE
const MOST_CHANGE_BYTES = (256 * 1024 * 1024) / PART_OF_SIZE

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let logs: string

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': WIDGETS })
    addPage(app)
    allowSql(app)
    // The probe makes rules due. The test of the schedule starts the job itself
    removeSchedules(app)
    // This file checks what goes and what moves, and `deadline.test.ts` checks all of the limit of the time. So only a
    // rule with this name uses time here
    setOffboardClock(app, SLOW_WRITES)
    const directory = join(app.dir, 'packages/core/server')
    const entry = join(directory, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(directory, 'probe.ts'), PROBE)
    changeCore(app, 'automation/limits.ts', [
        ['const MOST_ORG = 5_000\n', `const MOST_ORG = ${MOST_ORG}\n`],
        ['size: 40_000_000,', `size: ${MOST_SIZE},`],
    ])
    vi.stubEnv('FERROBASE_WRITES_MAX_CHANGE_BYTES', String(MOST_CHANGE_BYTES))
    // Beside the app, so `app.remove()` removes the log too
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    vi.unstubAllEnvs()
})

const probe = (args: Record<string, unknown>) =>
    boss.connection.call('core.probeOffboard', args) as Promise<unknown>
const find = (collection: string, where: object) =>
    probe({ op: 'find', collection, where }) as Promise<Row[]>

async function ruleOf(id: string) {
    const [row] = await find('core/rules', { id: { _eq: id } })
    if (row === undefined) throw new Error(`no rule ${id}`)
    return row
}
const secretsOf = async (id: string) =>
    (await find('core/rule_secrets', { rule: { _eq: id } })).map(({ value }) => value)
const runsOf = (id: string) => find('core/rule_runs', { rule: { _eq: id } })

const post = (secret: string) => ({
    uid: 'a',
    ref: 'core:post-webhook',
    params: { url: 'https://example.org', secret },
})
const stub = (what: string, uid = 'a') => ({ uid, ref: `gadgets:${what}`, params: {} })

const rule = (owner: string, values: Row = {}) => ({
    id: newId(),
    name: 'r',
    scope: 'org',
    owner,
    trigger_ref: 'core:manual',
    trigger_config: {},
    conditions: { match: 'all', groups: [] },
    actions: [post('s3cret')],
    ...values,
})
const PERSONAL = { scope: 'personal' }
const OFF = { enabled: false }
const DAILY = { trigger_ref: 'core:schedule', trigger_config: { cron: '0 0 1 1 *' } }

async function make(client: SignedInClient, values: Row = {}) {
    const row = rule(client.id, values)
    await insert(client, 'core/rules', row)
    return row.id
}

/** One rule of each kind of a person who leaves. */
async function makeEach(leaver: SignedInClient) {
    return {
        personal: await make(leaver, PERSONAL),
        personalOff: await make(leaver, { ...PERSONAL, ...OFF }),
        org: await make(leaver, DAILY),
        orgOff: await make(leaver, OFF),
    }
}

interface Removal {
    to?: SignedInClient
    dryRun?: boolean
    options?: object
}

async function removal(client: SignedInClient, path: string, { to, dryRun, options }: Removal) {
    const query = new URLSearchParams({
        ...(to && { transferTo: to.id }),
        ...(dryRun && { dryRun: 'true' }),
    })
    const answer = await client.fetch(`/api/auth/${path}?${query}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(options ? { options } : {}),
    })
    return { status: answer.status, body: await answer.json() }
}
async function removeUser({ id, connection }: SignedInClient, given: Removal = {}) {
    // The end of the session is an error of an open connection
    connection.close()
    // A test before can have moved the clock of the server past the end of the session
    boss = await clients.signInAgain(boss)
    return removal(boss, `admin/users/${id}`, given)
}

const counted = (counts: Record<string, number>) => ({
    status: 200,
    body: {
        packages: {
            core: {
                personalRulesStopped: 0,
                orgRulesMoved: 0,
                orgRulesOff: 0,
                orgRulesNotMoved: 0,
                ...counts,
            },
        },
    },
})

describe('the rules of a user who is deleted', () => {
    test('with a new owner: the rules of the organization go on as they were', async () => {
        const leaver = await clients.signIn('admin')
        const heir = await clients.signIn('admin')
        const ids = await makeEach(leaver)
        const own = await make(heir, PERSONAL)
        const before = await ruleOf(ids.org)
        expect(await removeUser(leaver, { to: heir })).toMatchObject(
            counted({ personalRulesStopped: 1, orgRulesMoved: 2 })
        )
        // The few secrets of almost each person go in the delete itself
        for (const id of [ids.personal, ids.personalOff]) expect(await secretsOf(id)).toEqual([])
        await settleJobs(server)
        expect(await ruleOf(ids.org)).toEqual({
            ...before,
            owner: heir.id,
            _version: expect.any(Number),
        })
        expect(await ruleOf(ids.orgOff)).toMatchObject({ owner: heir.id, enabled: false })
        for (const id of [ids.org, ids.orgOff, own]) expect(await secretsOf(id)).toEqual(['s3cret'])
        for (const id of [ids.personal, ids.personalOff]) {
            expect(await ruleOf(id)).toMatchObject({ owner: leaver.id, enabled: false })
            expect(await secretsOf(id)).toEqual([])
        }
        expect(await ruleOf(own)).toMatchObject({ owner: heir.id, enabled: true })
    })

    test('with no new owner: the rules of the organization are off, and the managers see them', async () => {
        const leaver = await clients.signIn('admin')
        const ids = await makeEach(leaver)
        expect(await removeUser(leaver)).toMatchObject(
            counted({ personalRulesStopped: 1, orgRulesOff: 1 })
        )
        await settleJobs(server)
        for (const id of Object.values(ids)) {
            expect(await ruleOf(id)).toMatchObject({
                owner: leaver.id,
                enabled: false,
                next_run_at: null,
            })
        }
        for (const id of [ids.org, ids.orgOff]) expect(await secretsOf(id)).toEqual(['s3cret'])
        for (const id of [ids.personal, ids.personalOff]) expect(await secretsOf(id)).toEqual([])
        const admin = await clients.signIn('admin')
        const seen = (await rows(admin, 'core/rules')).map(({ id }) => id)
        expect(seen).toEqual(expect.arrayContaining([ids.org, ids.orgOff]))
        expect(seen).not.toContain(ids.personal)
    })

    test('the delete of the own account is one with no new owner', async () => {
        const leaver = await clients.signIn('admin')
        const ids = await makeEach(leaver)
        leaver.connection.close()
        expect(await removal(leaver, 'me', {})).toMatchObject(
            counted({ personalRulesStopped: 1, orgRulesOff: 1 })
        )
        await settleJobs(server)
        expect(await ruleOf(ids.personal)).toMatchObject({ owner: leaver.id, enabled: false })
        expect(await ruleOf(ids.org)).toMatchObject({ owner: leaver.id, enabled: false })
        expect(await secretsOf(ids.org)).toEqual(['s3cret'])
        expect(await secretsOf(ids.personal)).toEqual([])
    })

    test('a member gets no rule of the organization', async () => {
        const leaver = await clients.signIn('admin')
        const ids = await makeEach(leaver)
        const heir = await clients.signIn('member')
        expect(await removeUser(leaver, { to: heir })).toMatchObject(
            counted({
                personalRulesStopped: 1,
                orgRulesOff: 1,
                orgRulesNotMoved: 2,
            })
        )
        for (const id of [ids.org, ids.orgOff]) {
            expect(await ruleOf(id)).toMatchObject({ owner: leaver.id, enabled: false })
        }
    })

    test('an admin who turns on a rule with a deleted owner becomes its owner', async () => {
        const leaver = await clients.signIn('admin')
        const { org } = await makeEach(leaver)
        await removeUser(leaver)
        const admin = await clients.signIn('admin')
        await update(admin, 'core/rules', org, { enabled: true })
        expect(await ruleOf(org)).toMatchObject({
            owner: admin.id,
            enabled: true,
            next_run_at: expect.any(Number),
        })
        expect(await secretsOf(org)).toEqual(['s3cret'])
    })
})

describe('a delete that does not end', () => {
    test.each<[string, Removal, number]>([
        ['a dry run', { dryRun: true }, 200],
        ['a refusal of another part', { options: { fail: true } }, 409],
    ])('%s changes nothing', async (_what, given, status) => {
        const leaver = await clients.signIn('admin')
        const heir = await clients.signIn('admin')
        const ids = Object.values(await makeEach(leaver))
        const state = async () => ({
            rules: await Promise.all(ids.map(ruleOf)),
            secrets: await Promise.all(ids.map(secretsOf)),
        })
        const before = await state()
        for (const to of [heir, undefined]) {
            expect((await removeUser(leaver, { ...given, to })).status).toBe(status)
            await settleJobs(server)
            expect(await state()).toEqual(before)
        }
    })
})

describe('another write gives no rule away', () => {
    /** The answer of a write with no user, in a job. */
    async function inJob(id: string, set: Row, as: { id: string; role: string } | null = null) {
        await probe({ op: 'job', id, set, as })
        await settleJobs(server)
        return probe({ op: 'get', key: 'answer' })
    }

    test('of a client, or of a function of the server that a user calls', async () => {
        const admin = await clients.signIn('admin')
        const id = await make(boss)
        await update(boss, 'core/rules', id, { owner: admin.id })
        expect((await ruleOf(id)).owner).toBe(boss.id)
        await probe({ op: 'admin', id, set: { owner: admin.id } })
        expect((await ruleOf(id)).owner).toBe(boss.id)
    })

    test('of a job', async () => {
        const admin = await clients.signIn('admin')
        const id = await make(boss)
        const set = { owner: admin.id }
        expect(await inJob(id, set)).toBe('rule_owner_fixed')
        expect(await inJob(id, set, { id: boss.id, role: 'owner' })).toBe('rule_owner_fixed')
        expect((await ruleOf(id)).owner).toBe(boss.id)
        // A job can still do its work
        expect(await inJob(id, { failed_runs: 1 })).toBe('written')
    })

    test('of a hook in a write with no user, when it writes as a user', async () => {
        const admin = await clients.signIn('admin')
        const id = await make(boss)
        const given = { id, owner: admin.id }
        const inHook = async (as: string | null) => {
            await probe({ op: 'give', give: { ...given, as } })
            await settleJobs(server)
            return probe({ op: 'get', key: 'answer' })
        }
        expect(await inHook(boss.id)).toBe('rule_owner_fixed')
        expect((await ruleOf(id)).owner).toBe(boss.id)
        // With full authority, the guard cannot tell this write from an offboard
        expect(await inHook(null)).toBe('written')
        expect((await ruleOf(id)).owner).toBe(admin.id)
    })

    test('of an offboard, for a personal rule or for a person who may not run the rule', async () => {
        const leaver = await clients.signIn('admin')
        const { personal, org } = await makeEach(leaver)
        const admin = await clients.signIn('admin')
        const member = await clients.signIn('member')
        for (const [to, take] of [
            [admin, personal],
            [member, org],
        ] as const) {
            const answer = await removeUser(leaver, { to, options: { take } })
            expect(answer.status).toBe(409)
            expect(JSON.stringify(answer.body)).toContain('rule_owner_fixed')
            expect(await ruleOf(take)).toMatchObject({ owner: leaver.id, enabled: true })
        }
    })
})

// Both persons have the most personal rules for one trigger
test('many rules go in one delete, and the new owner gets no personal rule', async () => {
    const most = RULES_OF_PERSON.count
    const leaver = await clients.signIn('admin')
    const heir = await clients.signIn('admin')
    /** In parts, because the hooks of one write have little time. */
    async function makeMany(client: SignedInClient, count: number, values: Row) {
        const made = Array.from({ length: count }, () => rule(client.id, values))
        for (let start = 0; start < count; start += 25) {
            await client.connection.write(
                made
                    .slice(start, start + 25)
                    .map(row => ({ op: 'insert', collection: 'core/rules', row })),
                { jsonFields: new Set(Object.keys(rule(client.id))) }
            )
        }
    }
    await makeMany(leaver, most, PERSONAL)
    await makeMany(leaver, 50, {})
    await makeMany(heir, most, { ...PERSONAL, actions: [stub('note')] })

    expect(await removeUser(leaver, { to: heir })).toMatchObject(
        counted({ personalRulesStopped: most, orgRulesMoved: 50 })
    )
    const ofHeir = await find('core/rules', { owner: { _eq: heir.id } })
    expect(ofHeir.filter(({ scope }) => scope === 'personal')).toHaveLength(most)
    expect(ofHeir.filter(({ scope }) => scope === 'org')).toHaveLength(50)
    // The limit still holds for the new owner
    await expect(make(heir, PERSONAL)).rejects.toMatchObject({ reason: 'too_many_rules' })
})

// A new server gives a read 10,000 rows, and the hook 128 MiB of memory. Rules that are off, and rules of the
// organization, have no limit of number.
describe('many rules', () => {
    /** Makes `count` rules of the person in all, with the first one. Each copy has `secrets`. */
    const copy = ({ id: owner }: SignedInClient, id: string, count: number, secrets = 1) =>
        copyRule(server, id, Array(count - 1).fill(owner), secrets)
    const numbersOf = ({ id }: SignedInClient) => numbersOfRules(server, id)
    /** Past the save, which refuses so many actions. */
    const setSmallActions = (id: string, count: number) =>
        withDatabase(server, database =>
            database
                .prepare(
                    `UPDATE core_rules SET size = NULL, actions = (
                        WITH RECURSIVE action(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM action WHERE n < ?)
                        SELECT json_group_array(
                            json_object('uid', '' || n, 'ref', 'core:notify', 'params', json_object('title', 'x'))
                        ) FROM action
                    ) WHERE id = ?`
                )
                .run(count, id)
        )

    const setOrgNames = ({ id }: SignedInClient, name: string) =>
        withDatabase(server, database =>
            database
                .prepare("UPDATE core_rules SET name = ? WHERE owner = ? AND scope = 'org'")
                .run(name, id)
        )

    const dropRulesOf = ({ id }: SignedInClient) =>
        withDatabase(server, database =>
            database.prepare('DELETE FROM core_rules WHERE owner = ?').run(id)
        )

    interface Many {
        personalOff: number
        /** The small actions of each personal rule that is off, when they are many. */
        actionsOff?: number
        personalOn: number
        /** The secrets of each copy of a personal rule that is on. */
        secretsOn: number
    }
    // - One read of server code gives 10,000 rows at most (`MAX_FIND_ROWS` of Ferrobase): the rules that are off
    // - One aggregate gives 1,000 groups at most, and the delete itself deletes 1,000 secrets at most (`IN_DELETE`): the
    //   10 copies that are on have 1,010 secrets
    const MORE_THAN_A_READ = { personalOff: 10_001, personalOn: 11, secretsOn: 101 }
    // The hook has 128 MiB of memory, and the job 16 MiB. Small values cost much more memory than one long text: one read
    // of 16 of these rules ends the hook, and one of 12 does not
    const MORE_THAN_THE_MEMORY = {
        personalOff: 16,
        actionsOff: 18_000,
        personalOn: 2,
        secretsOn: 1,
    }
    // The delete itself writes each of these, in the 5 s of all offboard hooks. So they are few. The test of the limit
    // below has more of them than one aggregate gives
    const ORG = 3

    test.each<[string, boolean, Many]>([
        ['more than one read gives', true, MORE_THAN_A_READ],
        ['more than one read gives', false, MORE_THAN_A_READ],
        ['with 1 MiB of small actions', true, MORE_THAN_THE_MEMORY],
        ['with 1 MiB of small actions', false, MORE_THAN_THE_MEMORY],
    ])('%s, with a new owner: %s', async (_what, hasHeir, many) => {
        const { personalOff, actionsOff, personalOn, secretsOn } = many
        const leaver = await clients.signIn('admin')
        const to = hasHeir ? await clients.signIn('admin') : undefined
        const off = await make(leaver, { ...PERSONAL, ...OFF })
        if (actionsOff !== undefined) setSmallActions(off, actionsOff)
        copy(leaver, off, personalOff)
        copy(leaver, await make(leaver, PERSONAL), personalOn, secretsOn)
        copy(leaver, await make(leaver), ORG)
        const before = {
            'personal off': [personalOff, personalOff],
            'personal on': [personalOn, (personalOn - 1) * secretsOn + 1],
            'org on': [ORG, ORG],
        }
        expect(numbersOf(leaver)).toEqual(before)

        // When the time of core ends, core stops the delete itself, before Ferrobase does it with no reason
        setOrgNames(leaver, SLOW)
        const slowWrites = () => linesOf(logs, 'gadgets.slow').length
        const start = slowWrites()
        expect(await removal(boss, `admin/users/${leaver.id}`, { to })).toMatchObject({
            status: 409,
            body: {
                error: {
                    code: 'offboard_refused',
                    detail: { package: 'core', reason: 'too_much_work' },
                },
            },
        })
        // Two of the three writes use all the time. A later part of core would also refuse, but only after the third
        expect(slowWrites() - start).toBe(2)
        await settleJobs(server)
        expect(numbersOf(leaver)).toEqual(before)
        setOrgNames(leaver, 'r')

        const answer = await withLog(server, async () => {
            const given = await removeUser(leaver, { to })
            expect(given.status, JSON.stringify(given.body)).toBe(200)
            return given
        })

        expect(answer).toMatchObject(
            counted({
                personalRulesStopped: personalOn,
                ...(hasHeir ? { orgRulesMoved: ORG } : { orgRulesOff: ORG }),
            })
        )
        await settleJobs(server)
        const personal = { 'personal off': [personalOff + personalOn, 0] }
        const ofOrg = [ORG, ORG]
        expect(numbersOf(leaver)).toEqual(hasHeir ? personal : { ...personal, 'org off': ofOrg })
        if (to !== undefined) expect(numbersOf(to)).toEqual({ 'org on': ofOrg })
        // The last tests of this file move the clock over the jobs of each day. These must pass the large rules, so the
        // large ones stay. The many small ones would only take time there
        if (actionsOff === undefined) dropRulesOf(leaver)
    })

    test('a member gets none of them', async () => {
        const leaver = await clients.signIn('admin')
        const to = await clients.signIn('member')
        copy(leaver, await make(leaver), ORG)
        copy(leaver, await make(leaver, OFF), ORG)
        expect(await removeUser(leaver, { to })).toMatchObject(
            counted({ orgRulesOff: ORG, orgRulesNotMoved: 2 * ORG })
        )
        expect(numbersOf(leaver)).toEqual({ 'org off': [2 * ORG, 2 * ORG] })
        expect(numbersOf(to)).toEqual({})
    })

    const { org, tooLarge } = OFFBOARD_LIMITS.texts
    /** The number is that of the copy of the app. */
    const inCopy = ({ own, other }: typeof org) => ({
        own: own.replace(String(OFFBOARD_LIMITS.org), String(MOST_ORG)),
        other: other.replace(String(OFFBOARD_LIMITS.org), String(MOST_ORG)),
    })
    // Near the most of one rule
    const LONG_TEXT = {
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'x'.repeat(60_850) } }],
    }

    test('personal rules of any size do not stop the delete', async () => {
        const leaver = await clients.signIn('admin')
        copy(leaver, await make(leaver, { ...LONG_TEXT, ...PERSONAL }), 90)
        copy(leaver, await make(leaver, { ...LONG_TEXT, ...PERSONAL, ...OFF }), 50)
        expect(await removeUser(leaver)).toMatchObject(counted({ personalRulesStopped: 90 }))
        await settleJobs(server)
        expect(numbersOf(leaver)).toEqual({ 'personal off': [140, 0] })
    })

    const refused = (message: string) => ({
        status: 409,
        body: {
            error: {
                code: 'offboard_refused',
                detail: { package: 'core', reason: 'too_many_rules', message },
            },
        },
    })
    /** Who deletes a rule is the person that the text names. */
    async function expectRefused(leaver: SignedInClient, texts: typeof org) {
        const before = numbersOf(leaver)
        const path = `admin/users/${leaver.id}`
        expect(await removal(boss, path, { dryRun: true })).toMatchObject(refused(texts.other))
        expect(await removal(boss, path, {})).toMatchObject(refused(texts.other))
        expect(await removal(leaver, 'me', {})).toMatchObject(refused(texts.own))
        expect(numbersOf(leaver)).toEqual(before)
    }

    test('one rule of the organization above the limit is refused', async () => {
        const leaver = await clients.signIn('admin')
        const id = await make(leaver)
        copy(leaver, id, MOST_ORG + 1)
        await expectRefused(leaver, inCopy(org))

        // The limit itself passes, with more rules than one aggregate gives
        await remove(boss, 'core/rules', id)
        expect(numbersOf(leaver)['org on']?.[0]).toBe(MOST_ORG)
        const path = `admin/users/${leaver.id}`
        // With the log, which alone says why an answer has the status 500
        await withLog(server, async () => {
            expect(await removal(boss, path, { dryRun: true })).toMatchObject(
                counted({ orgRulesOff: MOST_ORG })
            )
        })
        // Each manager gets the rules of the organization, and those of the later tests do not need these
        dropRulesOf(leaver)
    })

    // The delete at the limit also proves that these rules are below the bytes that one transaction can change: see
    // `PART_OF_SIZE`. A character of this text has three bytes, the most for a character that counts one time
    test('rules of the organization that are too large in all are refused', async () => {
        const leaver = await clients.signIn('admin')
        const id = await make(leaver, {
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: '的'.repeat(60_850) } }],
        })
        const { size } = await ruleOf(id)
        const most = Math.floor(MOST_SIZE / Number(size))
        expect(most).toBeGreaterThan(300 / PART_OF_SIZE)
        copy(leaver, id, most + 1)
        await expectRefused(leaver, tooLarge)

        await remove(boss, 'core/rules', id)
        const answer = await withLog(server, async () => {
            const given = await removeUser(leaver)
            expect(given.status, JSON.stringify(given.body)).toBe(200)
            return given
        })
        expect(answer).toMatchObject(counted({ orgRulesOff: most }))
    })
})

describe('what is at work at the delete', () => {
    const NOT_ADMIN =
        'The author of this rule is not an admin any more. An admin must save it again.'
    const OTHER_OWNER =
        'This rule has another owner now, so this run stopped. The next runs use the rights of the new owner.'
    const ON_LABEL = { trigger_ref: 'gadgets:label-added' }
    const addLabel = (client: SignedInClient) =>
        insert(client, 'core/labels', {
            id: newId(),
            name: 'a label',
            color: 'red',
            scope: 'personal',
            user: client.id,
        })
    const actedAs = async (id: string) =>
        (((await probe({ op: 'get', key: 'acted' })) ?? []) as string[]).filter(text =>
            text.endsWith(` as ${id}`)
        )
    const settle = () => settleJobs(server, { expected: 'not now' })

    test.each([
        ['personal', true, 'The author of this rule cannot use rules any more.'],
        ['org', true, OTHER_OWNER],
        ['org', false, NOT_ADMIN],
    ] as const)('a run of the scope %s stops, with a new owner: %s', async (scope, hasHeir, text) => {
        const leaver = await clients.signIn('admin')
        const to = hasHeir ? await clients.signIn('admin') : undefined
        const actions = [stub('late'), stub('note', 'b')]
        const id = await make(leaver, { ...ON_LABEL, scope, actions })
        await probe({ op: 'delete', key: 'held' })
        await probe({ op: 'delete', key: 'released' })
        await addLabel(leaver)
        await untilPasses(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true))
        expect((await removeUser(leaver, { to })).status).toBe(200)
        if (scope === 'personal') {
            await untilPasses(async () => expect((await ruleOf(id)).enabled).toBe(false))
        }
        await probe({ op: 'set', key: 'released', value: true })
        await settle()
        // The action that waited cannot write as the leaver, and the next one does not start
        const written = await find('core/labels', { user: { _eq: leaver.id } })
        expect(written.map(({ name }) => name)).toEqual(['a label'])
        expect(await actedAs(leaver.id)).toEqual([])
        expect(await runsOf(id)).toMatchObject([
            {
                // Only a rule that has a new owner is still on
                error: text === OTHER_OWNER ? OTHER_OWNER : RULE_OFF,
                results: [{ ref: 'gadgets:late', status: 'error', message: text }],
                run_plan: null,
                finished_at: expect.any(Number),
            },
        ])
        // The rule of another test must not run for the next label
        await update(boss, 'core/rules', id, OFF).catch(() => {})
    })

    test('a run of the leaver that fails is no failure of the rule of the new owner', async () => {
        const leaver = await clients.signIn('admin')
        const heir = await clients.signIn('admin')
        const id = await make(leaver, { ...ON_LABEL, actions: [stub('late')] })
        // One more failure turns the rule off
        await probe({ op: 'job', id, set: { failed_runs: 19 }, as: null })
        await settle()
        await probe({ op: 'delete', key: 'held' })
        await probe({ op: 'delete', key: 'released' })
        await addLabel(leaver)
        await untilPasses(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true))
        expect((await removeUser(leaver, { to: heir })).status).toBe(200)
        await probe({ op: 'set', key: 'released', value: true })
        await settle()
        expect(await runsOf(id)).toMatchObject([
            { results: [{ status: 'error', message: OTHER_OWNER }], run_plan: null },
        ])
        expect(await ruleOf(id)).toMatchObject({
            owner: heir.id,
            enabled: true,
            failed_runs: 19,
        })
        await update(boss, 'core/rules', id, OFF)
    })

    test('a rule that an admin turns on after the delete runs as this admin', async () => {
        const leaver = await clients.signIn('admin')
        const id = await make(leaver, { ...ON_LABEL, actions: [stub('note')] })
        expect((await removeUser(leaver)).status).toBe(200)
        const admin = await clients.signIn('admin')
        await update(admin, 'core/rules', id, { enabled: true })
        await addLabel(admin)
        await settle()
        expect(await actedAs(admin.id)).toEqual([`${id} as ${admin.id}`])
        await update(boss, 'core/rules', id, OFF)
    })

    test('an event that waits runs only the rules that go on, as the new owner', async () => {
        const leaver = await clients.signIn('admin')
        const heir = await clients.signIn('admin')
        const given = { ...ON_LABEL, actions: [stub('note')] }
        const personal = await make(leaver, { ...given, ...PERSONAL })
        const org = await make(leaver, given)
        await probe({ op: 'set', key: 'closed', value: true })
        await addLabel(leaver)
        await server.hooks.settled()
        await server.jobs.idle()
        expect((await removeUser(leaver, { to: heir })).status).toBe(200)
        await probe({ op: 'delete', key: 'closed' })
        await settle()
        expect(await actedAs(leaver.id)).toEqual([])
        expect(await actedAs(heir.id)).toEqual([`${org} as ${heir.id}`])
        expect(await runsOf(personal)).toEqual([])
        await update(boss, 'core/rules', org, OFF)
    })

    test('a run by hand that waits does not run a rule of the leaver', async () => {
        const leaver = await clients.signIn('admin')
        const actions = [stub('note')]
        const ids = [await make(leaver, { ...PERSONAL, actions }), await make(leaver, { actions })]
        expect((await removeUser(leaver)).status).toBe(200)
        for (const ruleId of ids) {
            const request = { ruleId, record: null, depth: 0, evenIfOff: true }
            await probe({ op: 'start', request })
            await settle()
            expect(await runsOf(ruleId)).toMatchObject([
                { matched: false, error: expect.stringMatching(/^The author of this rule/) },
            ])
        }
        expect(await actedAs(leaver.id)).toEqual([])
    })

    // The job of the clean-up can come late. So these rules are on again and have a secret, as before the job. The delete
    // itself turns off a rule of the organization. It is on again here, so that only `ruleActor` can refuse it
    describe.each([
        ['personal', 'The author of this rule cannot use rules any more.'],
        ['org', NOT_ADMIN],
    ])('a rule that is still on: %s', (scope, refusedWith) => {
        const REFUSED = {
            matched: false,
            error: refusedWith,
            results: [],
            run_plan: null,
            finished_at: expect.any(Number),
        }
        const asBeforeTheJob = (id: string) => probe({ op: 'left', id })
        const makeLeft = async (values: Row) => {
            const leaver = await clients.signIn('admin')
            const id = await make(leaver, { scope, ...values })
            expect((await removeUser(leaver)).status).toBe(200)
            await settle()
            await asBeforeTheJob(id)
            expect(await ruleOf(id)).toMatchObject({ enabled: true, next_run_at: 1 })
            expect(await secretsOf(id)).toEqual(['s3cret'])
            return { leaver, id }
        }
        const NOTE = { actions: [stub('note')] }

        test('does not run for an event', async () => {
            const { leaver, id } = await makeLeft({ ...ON_LABEL, ...NOTE })
            await probe({ op: 'label', value: leaver.id })
            await settle()
            expect(await actedAs(leaver.id)).toEqual([])
            expect(await runsOf(id)).toMatchObject([REFUSED])
            await probe({ op: 'admin', id, set: OFF })
        })

        test('does not run by its schedule', async () => {
            const { leaver, id } = await makeLeft({ ...DAILY, ...NOTE })
            await probe({ op: 'enqueue', key: 'automation-schedules', value: {} })
            await settle()
            expect(await actedAs(leaver.id)).toEqual([])
            expect(await runsOf(id)).toMatchObject([REFUSED])
        })

        test('does not run by hand', async () => {
            const { leaver, id } = await makeLeft(NOTE)
            for (const evenIfOff of [false, true]) {
                await probe({
                    op: 'start',
                    request: { ruleId: id, record: null, depth: 0, evenIfOff },
                })
                await settle()
            }
            expect(await actedAs(leaver.id)).toEqual([])
            expect(await runsOf(id)).toMatchObject([REFUSED, REFUSED])
        })

        test('sends no webhook and does no other action of a run at work', async () => {
            const leaver = await clients.signIn('admin')
            const actions = [stub('late', 'b'), post('s3cret'), stub('note', 'c')]
            const id = await make(leaver, { scope, ...ON_LABEL, actions })
            await probe({ op: 'delete', key: 'held' })
            await probe({ op: 'delete', key: 'released' })
            await addLabel(leaver)
            await untilPasses(async () =>
                expect(await probe({ op: 'get', key: 'held' })).toBe(true)
            )
            expect((await removeUser(leaver)).status).toBe(200)
            await untilPasses(async () => expect((await ruleOf(id)).enabled).toBe(false))
            await asBeforeTheJob(id)
            await probe({ op: 'set', key: 'released', value: true })
            await settle()
            expect(await actedAs(leaver.id)).toEqual([])
            const { error } = REFUSED
            expect(await runsOf(id)).toMatchObject([
                {
                    error,
                    results: [{ ref: 'gadgets:late', status: 'error', message: error }],
                    run_plan: null,
                },
            ])
            await probe({ op: 'admin', id, set: OFF })
        })

        test('does not run in a new try of an event from before the delete', async () => {
            const leaver = await clients.signIn('admin')
            const id = await make(leaver, { scope, ...ON_LABEL, ...NOTE })
            await probe({ op: 'set', key: 'closed', value: true })
            await addLabel(leaver)
            await server.hooks.settled()
            await server.jobs.idle()
            expect((await removeUser(leaver)).status).toBe(200)
            await untilPasses(async () => expect((await ruleOf(id)).enabled).toBe(false))
            await asBeforeTheJob(id)
            await probe({ op: 'delete', key: 'closed' })
            await settle()
            expect(await actedAs(leaver.id)).toEqual([])
            expect(await runsOf(id)).toMatchObject([REFUSED])
            await probe({ op: 'admin', id, set: OFF })
        })

        // Each member reads a rule of the organization
        if (scope !== 'personal') return
        test('and its secret are hidden from each other person', async () => {
            const { id } = await makeLeft({})
            for (const role of ['owner', 'admin', 'member'] as const) {
                const other = await clients.signIn(role)
                expect((await rows(other, 'core/rules')).map(row => row.id)).not.toContain(id)
                const secrets = await rows(other, 'core/rule_secrets').catch(() => [])
                expect(secrets).toEqual([])
                await expect(update(other, 'core/rules', id, { name: 'mine' })).rejects.toThrow()
            }
        })
    })
})

// The last tests, because they move the clock of the server
describe('the job that cleans up the personal rules', () => {
    const JOB = 'automation-deleted-owner'
    const HOUR = 60 * 60 * 1000
    // Ferrobase puts the cause, which is the hook of the probe, only in its log
    const STUCK = 'the server could not do this write'
    const rename = (id: string, name: string) => probe({ op: 'rename', id, value: name })
    const settle = () => settleJobs(server, { expected: STUCK })
    const stateOf = async (id: string) => {
        const { enabled, _version } = await ruleOf(id)
        return { enabled, _version, secrets: await secretsOf(id) }
    }
    const toldOf = async (name: string) =>
        (await find('core/notifications', { user: { _eq: boss.id } })).filter(({ body }) =>
            String(body).includes(name)
        )

    test('runs again after a stop, and changes nothing two times', async () => {
        const leaver = await clients.signIn('admin')
        const first = await make(leaver, PERSONAL)
        const stuck = await make(leaver, PERSONAL)
        const last = await make(leaver, PERSONAL)
        await probe({ op: 'set', key: 'stuck', value: stuck })
        expect((await removeUser(leaver)).status).toBe(200)
        await server.jobs.idle()
        // One rule with a fault does not keep the others on, and no secret waits for it
        const before = { first: await stateOf(first), last: await stateOf(last) }
        for (const state of Object.values(before)) {
            expect(state).toMatchObject({ enabled: false, secrets: [] })
        }
        expect(await stateOf(stuck)).toMatchObject({ enabled: true, secrets: [] })

        await probe({ op: 'delete', key: 'stuck' })
        await settle()
        const end = await stateOf(stuck)
        expect(end).toMatchObject({ enabled: false, secrets: [] })
        await probe({ op: 'enqueue', key: JOB, value: { user: leaver.id } })
        await settle()
        expect(await stateOf(stuck)).toEqual(end)
        expect({ first: await stateOf(first), last: await stateOf(last) }).toEqual(before)
    })

    test('does nothing to the rules of a person who is not deleted', async () => {
        const person = await clients.signIn('member')
        const id = await make(person, PERSONAL)
        const before = await stateOf(id)
        await probe({ op: 'enqueue', key: JOB, value: { user: person.id } })
        await settle()
        expect(await stateOf(id)).toEqual(before)
    })

    test('the owners and admins hear of a clean-up that failed, and the server tries again', async () => {
        const leaver = await clients.signIn('admin')
        const name = 'Ada of the stuck rule'
        await rename(leaver.id, name)
        const id = await make(leaver, PERSONAL)
        await probe({ op: 'set', key: 'stuck', value: id })
        expect((await removeUser(leaver)).status).toBe(200)
        // All its tries fail
        await settle()
        expect(await stateOf(id)).toMatchObject({ enabled: true, secrets: [] })
        expect(await toldOf(name)).toEqual([])

        await server.clock.advance(HOUR)
        await settle()
        expect(await toldOf(name)).toMatchObject([{ type: 'automation_disabled', is_read: false }])
        expect(linesOf(logs, 'are not cleaned up', leaver.id)).not.toEqual([])
        expect(await stateOf(id)).toMatchObject({ enabled: true })

        await probe({ op: 'delete', key: 'stuck' })
        await server.clock.advance(24 * HOUR)
        await settle()
        expect(await stateOf(id)).toMatchObject({ enabled: false })
        const told = (await toldOf(name)).length
        await server.clock.advance(24 * HOUR)
        await settle()
        expect(await toldOf(name)).toHaveLength(told)
    })

    test('nobody hears of a clean-up that ended', async () => {
        const leaver = await clients.signIn('admin')
        const name = 'Eve with no fault'
        await rename(leaver.id, name)
        await make(leaver, PERSONAL)
        expect((await removeUser(leaver)).status).toBe(200)
        await settle()
        await server.clock.advance(HOUR)
        await settle()
        expect(await toldOf(name)).toEqual([])
    })
})
