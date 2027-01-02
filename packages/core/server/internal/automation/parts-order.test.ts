// The rules of one event that need more than one dispatch job: 101 rules of the organization, of which one job takes
// 100. The actions of the next job come after those of the first one.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { newId, type Row } from '@ferrobase/client'
import { type Client, insert, rows, update } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { serve, untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, relation, text, user } from '@ferrobase/client/schema'
const all = () => and()
const rules = { read: all, create: all, update: all, delete: all }
export default defineSchema({
    boxes: collection({ fields: { title: text(), owner: relation('users') }, rules }),
    items: collection({ fields: { title: text() }, rules }),
    // Each title that an item got
    seen: collection({ fields: { item: text(), title: text() }, rules }),
    // With a row, the \`hold\` action of this item goes on
    releases: collection({ fields: { item: text() }, rules }),
})
`

const SERVER = `
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

hooks.beforeCommit('widgets/items', async ({ changes, db }) => {
    for (const { id, old, record } of changes) {
        if (old && record) await db.create('widgets/seen', { item: id, title: record.title })
    }
})

const text = { type: 'text' }
const owner = { type: 'relation', target: 'users' }
const item = { key: 'item', type: 'text' }

provideAutomation(
    'widgets',
    {
        triggers: [{ id: 'box-added', label: 'Added', collection: 'widgets/boxes', on: 'create', fields: ['title'] }],
        actions: [
            { id: 'hold', label: 'Hold', kind: 'native', params: [item] },
            { id: 'set', label: 'Set', kind: 'native', params: [item, { key: 'title', type: 'text' }] },
            { id: 'noop', label: 'Noop', kind: 'native' },
            { id: 'fail', label: 'Fail', kind: 'native' },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/boxes': { fields: { title: text, owner } },
            'widgets/items': { fields: { title: text } },
        },
        actions: {
            hold: {
                async run(ctx) {
                    const where = { item: { _eq: ctx.params.item } }
                    while ((await db.find('widgets/releases', { where, limit: 1 })).length === 0) {
                        await new Promise(resolve => setTimeout(resolve, 50))
                    }
                },
            },
            set: {
                async run(ctx) {
                    const set = { title: ctx.params.title }
                    await ctx.write(tx => tx.update('widgets/items', ctx.params.item, set))
                },
            },
            noop: { async run() {} },
            fail: {
                async run() {
                    throw new Error('no')
                },
            },
        },
    }
)
`

// In the code of core: it makes each write of the run of one rule fail, as a full disk does. With `slow`, the write of
// the end that the sixth attempt of a step makes stays open first, so that the server can stop in it. With `create`, a
// run with actions cannot be made, so the part of its rule fails in each try
const PROBE = `
import { hooks, kv, log, rpc } from 'ferrobase:server'

const NOT_FINISHED = 'The server could not finish this run.'

hooks.beforeCommit('core/rule_runs', async ({ changes }) => {
    for (const { old, record } of changes) {
        if (!record) continue
        const mode = await kv.get('probe-break:' + record.rule)
        if (mode === null) continue
        const isRefused = old ? mode !== 'create' : mode === 'create' && record.run_plan !== null
        if (!isRefused) continue
        log.warn('probe.refused', 'probe refused a write of a run')
        const isEnd = String(record.error).startsWith(NOT_FINISHED)
        if (isEnd && mode === 'slow') await new Promise(resolve => setTimeout(resolve, 1_000))
        throw new Error('the disk is full')
    }
})

rpc.define('core.probeBreak', async ({ rule, mode }) => {
    if (mode === null) await kv.delete('probe-break:' + rule)
    else await kv.set('probe-break:' + rule, mode)
    return null
})
`

// One more than a dispatch job takes
const RULES = 101
/** The last rule of the first job. */
const TAIL = RULES - 2

let app: ScratchApp
let prebuilt: string
let data: string
let server: Awaited<ReturnType<typeof serve>>
let admin: Client

// With the short delay, the five attempts before the ending one take 6 s
const start = (retryBaseMs = 200) => serve({ app, prebuilt, data, retryBaseMs })

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    for (const path of ['users.ts', 'migrations']) {
        cpSync(join(import.meta.dirname, '../../../../..', path), join(app.dir, path), {
            recursive: true,
        })
    }
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])
    data = mkdtempSync(join(tmpdir(), 'tinycld-order-'))
    server = await start()
    admin = await server.signIn('admin')
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
    if (data) rmSync(data, { recursive: true, force: true })
})

const write = (ops: Parameters<Client['connection']['write']>[0]) =>
    admin.connection.write(ops, { jsonFields: new Set(['conditions', 'actions']) })

/** Rules whose tail of the first job sets `first`, and whose last rule, of the next job, sets `last`. */
async function makeRules(item: string, tail: readonly string[], count = RULES) {
    const ids = Array.from({ length: count }, () => newId())
    const set = (title: string) => ({ ref: 'widgets:set', params: { item, title } })
    const actionsOf = (index: number) => {
        if (index === 0) return [{ ref: 'widgets:hold', params: { item } }]
        if (index === TAIL) {
            return [set('first'), ...tail.map(ref => ({ ref, params: {} }))]
        }
        return index === count - 1 ? [set('last')] : [{ ref: 'widgets:noop', params: {} }]
    }
    await write(
        ids.map((id, index) => ({
            op: 'insert' as const,
            collection: 'core/rules',
            row: {
                id,
                name: `rule ${index}`,
                scope: 'org',
                owner: admin.id,
                position: index + 1,
                trigger_ref: 'widgets:box-added',
                conditions: { match: 'all', groups: [] },
                actions: actionsOf(index).map((action, at) => ({ uid: `a${at}`, ...action })),
            },
        }))
    )
    return ids
}

const runsOf = async (ids: readonly string[]) => {
    const found = await rows(admin, 'core/rule_runs')
    return ids.map(id => found.filter(run => run.rule === id))
}

/** Starts the rules for a new item, and waits until each rule of both jobs has its run. The first action then holds. */
async function fire(tail: readonly string[]) {
    const item = newId()
    await insert(admin, 'widgets/items', { id: item, title: 'new' })
    const ids = await makeRules(item, tail)
    await insert(admin, 'widgets/boxes', { id: newId(), title: 'a box', owner: admin.id })
    await untilPasses(async () => {
        expect((await runsOf(ids)).filter(runs => runs.length === 1)).toHaveLength(RULES)
    })
    // Time for a chain that does not wait: the actions of the next job are few. With the order, nothing can happen here
    await sleep(1_000)
    return { item, ids }
}

/** Lets the chain go on, waits for the end of each run, and gives what happened. */
async function finish(item: string, ids: readonly string[]) {
    await insert(admin, 'widgets/releases', { id: newId(), item })
    let runs: Row[][] = []
    await untilPasses(async () => {
        runs = await runsOf(ids)
        const ended = runs.flat().filter(run => run.finished_at !== null)
        // A deleted rule has no run any more
        expect(ended).toHaveLength(runs.flat().length)
    })
    const seen = (await rows(admin, 'widgets/seen')).filter(row => row.item === item)
    const [found] = (await rows(admin, 'widgets/items')).filter(row => row.id === item)
    const off = ids.map(id => ({
        op: 'update' as const,
        collection: 'core/rules',
        id,
        set: { enabled: false },
    }))
    const there = new Set((await rows(admin, 'core/rules')).map(row => row.id))
    await write(off.filter(({ id }) => there.has(id)))
    return {
        runs: runs.map(of => of.length),
        titles: seen.sort((a, b) => String(a.id).localeCompare(String(b.id))).map(row => row.title),
        title: found?.title,
    }
}

const ONE_EACH = Array.from({ length: RULES }, () => 1)

test.each([
    ['ends', []],
    ['fails', ['widgets:fail']],
])('the next job waits for a run before it that %s', async (_name, tail) => {
    const { item, ids } = await fire(tail)
    expect(await finish(item, ids)).toEqual({
        runs: ONE_EACH,
        titles: ['first', 'last'],
        title: 'last',
    })
})

// The next two are no proof of the order: they pass also with jobs that do not wait. They prove that the order does not
// hold the next job for ever, when a run before it gets its end with no action
test('the next job is not held when the run before it is stopped', async () => {
    const { item, ids } = await fire([])
    await update(admin, 'core/rules', ids[TAIL] ?? '', { enabled: false })
    expect(await finish(item, ids)).toEqual({ runs: ONE_EACH, titles: ['last'], title: 'last' })
})

test('the next job is not held when the rule of the run before it is deleted', async () => {
    const { item, ids } = await fire([])
    await write([{ op: 'delete', collection: 'core/rules', id: ids[TAIL] ?? '' }])
    expect(await finish(item, ids)).toEqual({
        runs: ONE_EACH.with(TAIL, 0),
        titles: ['last'],
        title: 'last',
    })
})

/** Lets the chain go on up to the last attempt of the run of rule `TAIL`, whose writes fail in the way of `mode`. */
async function breakTail(mode: 'slow' | 'all') {
    const { item, ids } = await fire([])
    const rule = ids[TAIL] ?? ''
    await admin.connection.call('core.probeBreak', { rule, mode })
    const from = server.log().length
    await insert(admin, 'widgets/releases', { id: newId(), item })
    await untilPasses(() => {
        const lines = server.log().slice(from)
        expect(lines.some(line => line.includes('a run could not go on'))).toBe(true)
    })
    const repair = () => admin.connection.call('core.probeBreak', { rule, mode: null })
    return { item, ids, repair }
}

/** The run of `TAIL` with an error, and the next part after it. */
async function expectEndOfTail(item: string, ids: readonly string[]) {
    expect(await finish(item, ids)).toEqual({
        runs: ONE_EACH,
        titles: ['first', 'last'],
        title: 'last',
    })
    const [tail] = (await runsOf(ids))[TAIL] ?? []
    expect(tail?.error).toContain('The server could not finish this run.')
}

// The stop is in the write of the end, in the sixth attempt
test('the next job runs when the server stops while a step writes the end of its run', async () => {
    const { item, ids, repair } = await breakTail('slow')
    await server.stop('SIGKILL')
    // The next attempt starts at once, and can come before the repair. The one after it then comes soon
    server = await start(20)
    admin = await server.connect(admin.id)
    await repair()
    await expectEndOfTail(item, ids)
})

test('the next job runs when the write of the end of a step fails', async () => {
    const { item, ids, repair } = await breakTail('all')
    await repair()
    await expectEndOfTail(item, ids)
})

test('after a restart of the server in the middle, each run ends one time', async () => {
    const { item, ids } = await fire([])
    await server.stop()
    server = await start()
    admin = await server.connect(admin.id)
    expect(await finish(item, ids)).toEqual({
        runs: ONE_EACH,
        titles: ['first', 'last'],
        title: 'last',
    })
})

/**
 * For a stopped server: leaves the one job `name` as a stop in its attempt `attempt` leaves it, which is running, with
 * this count. No function of the server brings a job to a given attempt in the time of a test, and a stop cannot be
 * aimed at one, so this writes the row of the job.
 */
function cutInAttempt(name: string, attempt: number) {
    const database = new DatabaseSync(join(data, 'db/data.sqlite'))
    try {
        const cut = database.prepare(
            `UPDATE _jobs SET state = 'running', attempts = ? WHERE name = ? AND state IN ('waiting', 'running')`
        )
        expect(cut.run(attempt, name).changes).toBe(1)
    } finally {
        database.close()
    }
}

const refusals = (from: number) =>
    server
        .log()
        .slice(from)
        .filter(line => line.includes('probe refused a write of a run'))

async function restartAfterCut(name: string, attempt: number) {
    await server.stop('SIGKILL')
    cutInAttempt(name, attempt)
    server = await start()
    admin = await server.connect(admin.id)
}

// The first job of the event takes 100 rules. The run of the first rule of the next job cannot be made
test('no rule is lost when the server stops in the fifth attempt of a dispatch job', async () => {
    const item = newId()
    await insert(admin, 'widgets/items', { id: item, title: 'new' })
    const ids = await makeRules(item, [], RULES + 1)
    const bad = ids[RULES - 1] ?? ''
    await admin.connection.call('core.probeBreak', { rule: bad, mode: 'create' })
    const from = server.log().length
    await insert(admin, 'widgets/boxes', { id: newId(), title: 'a box', owner: admin.id })
    await untilPasses(() => {
        expect(refusals(from)).toHaveLength(4)
    })
    await restartAfterCut('automation-dispatch', 5)

    await untilPasses(async () => {
        expect((await runsOf(ids)).filter(runs => runs.length === 1)).toHaveLength(ids.length)
    })
    const [ofBad] = (await runsOf(ids))[RULES - 1] ?? []
    expect(ofBad?.error).toContain('The server was too slow to run this rule.')
    expect(await finish(item, ids)).toEqual({
        runs: ids.map(() => 1),
        titles: ['first', 'last'],
        title: 'last',
    })
})

// The sixth attempt is the first one that only ends the run
test('the next job runs when the server stops in the sixth attempt of a step, before its end', async () => {
    // With the long delay, no attempt comes between the repair and the stop
    await server.stop()
    server = await start(5_000)
    admin = await server.connect(admin.id)
    const { item, ids } = await fire([])
    const rule = ids[TAIL] ?? ''
    await admin.connection.call('core.probeBreak', { rule, mode: 'all' })
    const from = server.log().length
    await insert(admin, 'widgets/releases', { id: newId(), item })
    await untilPasses(() => {
        expect(refusals(from).length).toBeGreaterThan(0)
    })
    await admin.connection.call('core.probeBreak', { rule, mode: null })
    await restartAfterCut('automation-step', 6)

    await expectEndOfTail(item, ids)
})
