import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { deleteOldResults } from '@tinycld/core/server/internal/classifier/old-results'
import { ROUND_WAITS } from '@tinycld/core/server/internal/delete-parts'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLoggedLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// No client writes a result
const PROBE = `
import { hooks, jobs, log, rpc } from 'ferrobase:server'
import { deleteOldResults } from './internal/classifier/old-results'

jobs.define('probe-rows', async ({ payload: { collection, rows }, db }) => {
    for (let start = 0; start < rows.length; start += 500) {
        const batch = rows.slice(start, start + 500)
        await db.batch(batch.map(record => ({ create: collection, record })))
    }
})

// The job for old results, with a new result of the row between its read of the ids and its delete
jobs.define('probe-again', async ({ payload: { id }, db }) => {
    const between = {
        aggregate: (...args) => db.aggregate(...args),
        transaction: async (work, options) => {
            await db.update('core/classifications', id, { created: Date.now() })
            return db.transaction(work, options)
        },
    }
    await deleteOldResults({}, between, { jobs, log })
})

rpc.define('core.probeOld', async ({ op, payload, collection, where }, ctx) => {
    if (op === 'job') return jobs.enqueue('probe-rows', payload)
    if (op === 'again') return jobs.enqueue('probe-again', payload)
    return ctx.admin.db.find(collection, { where, limit: 1000 })
})

// A delete fails for a row of a 'stuck' record
hooks.beforeCommit('core/classifications', async ({ changes }) => {
    if (changes.some(({ record, old }) => !record && old.record_id === 'stuck')) throw new Error('this row stays')
})
`

const HOUR = 3_600_000
const DAY = 24 * HOUR

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

/** A new sign-in for each call: a move of the clock by days ends the session. */
async function probe(args: Row) {
    const boss = await clients.signIn('owner')
    return boss.connection.call('core.probeOld', args) as Promise<unknown>
}

async function add(collection: string, rows: Row[]) {
    await probe({ op: 'job', payload: { collection, rows } })
    await settleJobs(server)
}

const find = async (collection: string, where: Row) =>
    (await probe({ op: 'find', collection, where })) as Row[]

const result = (user: string, record_id: string, created: number) => ({
    app: 'widgets',
    collection: 'widgets/parts',
    record_id,
    user,
    created,
})

// By the user, which each test has alone: `_in` takes at most 100 record ids
const recordsLeft = async (user: string) => {
    const rows = await find('core/classifications', { user: { _eq: user } })
    return rows.map(row => String(row.record_id)).sort()
}

const failures = () => linesOf(logs, 'classifier.old_results', 'could not be deleted')

async function pass(time: number) {
    await server.clock.advance(time)
    await settleJobs(server)
}

/**
 * Moves the clock past the next time of the daily job, and past each next round that it can have after an error of a
 * busy machine: `settleJobs` does not wait for a job with a delay. Gives the lines of those errors.
 */
async function runDaily() {
    const known = failures().length
    const now = await server.clock.advance(0)
    const today = now - (now % DAY) + 3 * HOUR + 47 * 60_000
    await pass((today > now ? today : today + DAY) - now)
    for (const wait of ROUND_WAITS) await pass(wait)
    return failures().slice(known).filter(isLoggedLimitOfTime)
}

describe('the daily job for old results', () => {
    test('deletes a result of 91 days, keeps one of 89 days, and keeps the label', async () => {
        const { id: user } = await clients.signIn('owner')
        // The job runs up to one day after the dates are made
        const run = (await server.clock.advance(0)) + DAY
        await add('core/classifications', [
            result(user, 'old', run - 91 * DAY),
            result(user, 'young', run - 89 * DAY),
        ])
        const label = newId()
        await add('core/labels', [{ id: label, name: 'Junk', color: 'red', scope: 'shared' }])
        const onRecord = { collection: 'widgets/parts', record_id: 'old' }
        await add('core/label_assignments', [{ label, user, ...onRecord }])

        await runDaily()

        expect(await recordsLeft(user)).toEqual(['young'])
        expect(await find('core/label_assignments', { label: { _eq: label } })).toHaveLength(1)
    })

    // Before the test of a part that fails, whose rows stay and would be in the same part
    test('keeps a result that was made again after the job read its id', async () => {
        const { id: user } = await clients.signIn('owner')
        const at = (await server.clock.advance(0)) - 200 * DAY
        const again = { id: newId(), ...result(user, 'again', at) }
        await add('core/classifications', [result(user, 'old', at), again])

        await probe({ op: 'again', payload: { id: again.id } })
        await settleJobs(server)
        // When the delete got a limit of time, a next round does it
        for (const wait of ROUND_WAITS) await pass(wait)

        expect(await recordsLeft(user)).toEqual(['again'])
    })

    test('deletes more rows than one part, also when one part fails', async () => {
        const { id: user } = await clients.signIn('owner')
        const at = (await server.clock.advance(0)) - 100 * DAY
        // Oldest first: the stuck row is in the first part of 100
        const records = ['stuck', ...Array.from({ length: 249 }, (_, index) => `many-${index}`)]
        await add(
            'core/classifications',
            records.map((record, index) => result(user, record, at + index))
        )

        const known = failures().length

        await runDaily()

        // A next round has smaller parts, so it can leave less than the 100 rows of the part with the stuck one
        const left = await recordsLeft(user)
        expect(left).toContain('stuck')
        expect(records.slice(0, 100)).toEqual(expect.arrayContaining(left))
        const others = failures()
            .slice(known)
            .filter(line => !isLoggedLimitOfTime(line))
        expect(others.length).toBeGreaterThan(0)
        // The line of the job has the code of the failure only. Each failure is one of the hook that keeps the stuck row
        expect(others.filter(line => !line.includes('server_error'))).toEqual([])
        expect(linesOf(logs, 'hook_failed', 'this row stays')).toHaveLength(others.length)
    })
})

/** A `db` with `total` old results. A test server has no way to make a delete slow. */
function fake(total: number, { time = 0, code = '' } = {}) {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const enqueue = vi.fn()
    const sizes: number[] = []
    const ids = Array.from({ length: total }, (_, index) => `r${index}`)
    const db = {
        aggregate: async (_collection: string, { groupBy }: { groupBy?: string[] }) =>
            groupBy
                ? ids.map((id, index) => ({ group: [index, id] }))
                : [{ group: [], values: { count: total } }],
        transaction: (work: (tx: unknown) => unknown) =>
            work({
                aggregate: async () => ids.map(id => ({ group: [id] })).slice(0, 1),
                async batch(deletes: unknown[]) {
                    now += time
                    if (code) throw Object.assign(new Error('too slow'), { code })
                    sizes.push(deletes.length)
                },
            }),
    }
    const server = { jobs: { enqueue }, log: { error: vi.fn() } }
    const run = (payload = {}) =>
        deleteOldResults(payload, ...([db, server] as unknown as [never, never]))
    return { run, enqueue, sizes }
}

describe('the time of the job for old results', () => {
    test('goes on in a next job after half of its time', async () => {
        const { run, enqueue, sizes } = fake(300, { time: 6_000 })
        await run()
        expect(sizes).toHaveLength(1)
        expect(enqueue).toHaveBeenCalledExactlyOnceWith('classifier-old-results', {})
        vi.restoreAllMocks()
    })

    test('gives a passing error a next round, and the rounds have an end', async () => {
        const { run, enqueue } = fake(3, { code: 'transaction_closed' })
        for (const [round, delay] of ROUND_WAITS.entries()) {
            await run({ round })
            const next = { round: round + 1 }
            expect(enqueue).toHaveBeenLastCalledWith('classifier-old-results', next, { delay })
        }
        await run({ round: ROUND_WAITS.length })
        expect(enqueue).toHaveBeenCalledTimes(ROUND_WAITS.length)
        vi.restoreAllMocks()
    })
})
