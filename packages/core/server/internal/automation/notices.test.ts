import type { Db } from 'ferrobase:server'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import { PACKAGE_TIME } from '@tinycld/core/server/internal/automation/limits'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { RunOutcome } from '@tinycld/core/server/internal/automation/parts'
import { CORE_AUTOMATION } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { beforeEach, expect, test, vi } from 'vitest'

const RULE = { id: 'rule', name: 'A' }
const NOTICE = { rule: RULE, runId: 'run', matched: true, failed: false, limitReached: false }

/** The engine with `onRun` for one trigger of core, and a record that can go away. */
async function prepare({ row }: { row: object | null }) {
    // The list of the entries is of the module, and it closes at the first read
    vi.resetModules()
    const { addEntries, findTrigger, provideTriggerParts } = await import(
        '@tinycld/core/server/internal/automation/entries'
    )
    const notices = await import('@tinycld/core/server/internal/automation/notices')
    const keys: string[] = []
    const transaction = (run: () => unknown, { key }: { key: string }) => {
        keys.push(key)
        return run()
    }
    // No rule is there, so a cut name stays cut
    const db = { get: async () => row, aggregate: async () => [], transaction }
    const hooks = { beforeCommit: vi.fn(), after: vi.fn() }
    addEntries(
        'core',
        CORE_AUTOMATION,
        {
            server: { hooks, db, rpc: { define: vi.fn() } } as never,
            schema: CORE_SHAPE,
            actions: { 'apply-label': { mayUseRecord: { label: async () => true } } },
        },
        { waiting: ['form-submitted'], sends: {} }
    )
    const onRun = vi.fn<(outcome: RunOutcome) => void>()
    provideTriggerParts('core:user-added', { onRun })
    const jobs = { enqueue: vi.fn() }
    const server = { jobs, log: { error: vi.fn() } } as unknown as EngineServer
    const trigger = findTrigger('core:user-added')
    if (trigger === undefined) throw new Error('no trigger')
    /** Puts the notice in its job, and runs that job. */
    async function deliver(...[record, given]: DeliverArgs) {
        await notices.enqueueNotices(trigger as never, record, given, server.jobs)
        const [[name, payload] = []] = jobs.enqueue.mock.calls
        expect(name).toBe(notices.NOTICE_JOB)
        await notices.runNotices(payload as never, db as unknown as Db, server)
        return { payload, outcomes: onRun.mock.calls.map(([outcome]) => outcome) }
    }
    return { deliver, onRun, server, jobs, keys }
}

type Notices = typeof import('@tinycld/core/server/internal/automation/notices')
type DeliverArgs = [
    Parameters<Notices['enqueueNotices']>[1],
    Parameters<Notices['enqueueNotices']>[2],
]

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
const GONE = { collection: 'users', id: 'new', atEvent: null }

beforeEach(() => {
    vi.resetModules()
})

test('onRun gets the values of the plan when the row is gone', async () => {
    const { deliver } = await prepare({ row: null })
    const gone = { record: { id: 'new', name: 'Ada…' }, cutFields: ['name'] }
    const { outcomes } = await deliver({ ...GONE, gone }, [NOTICE])
    expect(outcomes).toEqual([{ ...NOTICE, ...gone }])
})

test('the row goes over the values of the plan, and the values at the event over the row', async () => {
    const { deliver } = await prepare({ row: { id: 'new', name: 'Now', role: 'member' } })
    const gone = { record: { id: 'new', name: 'Then' }, cutFields: ['name'] }
    const record = { ...GONE, atEvent: { name: 'At the event' }, gone }
    const { outcomes } = await deliver(record, [NOTICE])
    expect(outcomes).toMatchObject([
        { record: { id: 'new', name: 'At the event', role: 'member' }, cutFields: [] },
    ])
})

// A job has at most 256 KiB, and a job that cannot be made would roll back the end of the run
test('values and names that are too large for a job are cut', async () => {
    const { deliver } = await prepare({ row: null })
    const long = '"'.repeat(300_000)
    const gone = { record: { id: 'new', name: long, username: 'ada' }, cutFields: [] }
    const many = Array.from({ length: 100 }, () => ({
        ...NOTICE,
        rule: { id: 'r'.repeat(26), name: long },
    }))
    const { payload, outcomes } = await deliver({ ...GONE, gone }, many)
    expect(bytesOf(payload)).toBeLessThan(256 * 1024)
    expect(outcomes).toHaveLength(100)
    expect(outcomes[0]).toMatchObject({ record: { username: 'ada' }, cutFields: ['name'] })
})

// The row of a deleted record is gone, so the values at the event are all that there is
test('large values at the event are cut, and not lost', async () => {
    const { deliver } = await prepare({ row: null })
    const atEvent = Object.fromEntries(
        Array.from({ length: 24 }, (_, index) => [`f${index}`, 'x'.repeat(8000)])
    )
    const { payload, outcomes } = await deliver({ ...GONE, atEvent, gone: null }, [NOTICE])
    expect(bytesOf(payload)).toBeLessThan(256 * 1024)
    expect(outcomes[0]?.record?.f23).toMatch(/^x{1000,}…$/)
    expect(outcomes[0]?.cutFields).toEqual(Object.keys(atEvent))
})

test('a large value at the event does not go over the row', async () => {
    const body = 'x'.repeat(190 * 1024)
    const { deliver } = await prepare({ row: { id: 'new', body } })
    const { outcomes } = await deliver({ ...GONE, atEvent: { body }, gone: null }, [NOTICE])
    expect(outcomes[0]?.record?.body).toBe(body)
    expect(outcomes[0]?.cutFields).toEqual([])
})

test('a field that is complete at the event is not named as cut', async () => {
    const { deliver } = await prepare({ row: null })
    const gone = { record: { id: 'new', name: 'Ada…' }, cutFields: ['name'] }
    const record = { ...GONE, atEvent: { name: 'Ada Lovelace' }, gone }
    const { outcomes } = await deliver(record, [NOTICE])
    expect(outcomes[0]).toMatchObject({ record: { name: 'Ada Lovelace' }, cutFields: [] })
})

test('an onRun that does not end does not stop the others', async () => {
    const { deliver, onRun, server, jobs } = await prepare({ row: null })
    vi.useFakeTimers()
    onRun.mockImplementationOnce(() => new Promise<void>(() => {}))
    const delivered = deliver(null, [NOTICE, { ...NOTICE, runId: 'second' }])
    await vi.advanceTimersByTimeAsync(PACKAGE_TIME)
    const { outcomes } = await delivered
    vi.useRealTimers()
    expect(outcomes.map(({ runId }) => runId)).toEqual(['run', 'second'])
    expect(server.log.error).toHaveBeenCalledTimes(1)
    // Its next job, the first of its own
    expect(jobs.enqueue.mock.calls[1]?.[1]).toMatchObject({ notices: [{ runId: 'run' }] })
})

// A second attempt that stops at another notice makes its own next job, so a notice can come two times
test('the key of the next job names where it starts', async () => {
    const { deliver, onRun, keys } = await prepare({ row: null })
    vi.useFakeTimers()
    onRun.mockImplementationOnce(() => void vi.advanceTimersByTime(60_000))
    await deliver(null, [NOTICE, { ...NOTICE, runId: 'second' }])
    vi.useRealTimers()
    expect(keys).toEqual(['notices-of-run-second'])
})

test('an error of one onRun gives that notice a job of its own, and the others go on', async () => {
    const { deliver, onRun, server, jobs, keys } = await prepare({ row: null })
    onRun.mockImplementationOnce(() => {
        throw new Error('no')
    })
    const { payload, outcomes } = await deliver(null, [NOTICE, { ...NOTICE, runId: 'second' }])
    expect(outcomes).toHaveLength(2)
    expect(server.log.error).toHaveBeenCalledTimes(1)
    const [first] = (payload as { notices: object[] }).notices
    expect(jobs.enqueue.mock.calls[1]?.[1]).toEqual({ ...payload, notices: [first] })
    // When the job runs again, it makes no second one
    expect(keys).toEqual(['notice-alone-run'])
})

test('a job with one notice fails with the error of onRun, so it runs again', async () => {
    const { deliver, onRun, jobs } = await prepare({ row: null })
    onRun.mockImplementation(() => {
        throw new Error('no')
    })
    await expect(deliver(null, [NOTICE])).rejects.toThrow('no')
    expect(jobs.enqueue).toHaveBeenCalledTimes(1)
})

test('a job with no more time hands the rest to the next one', async () => {
    const { deliver, onRun, jobs } = await prepare({ row: null })
    vi.useFakeTimers()
    onRun.mockImplementationOnce(() => void vi.advanceTimersByTime(60_000))
    const second = { ...NOTICE, runId: 'second' }
    const { outcomes } = await deliver(null, [NOTICE, second])
    vi.useRealTimers()
    expect(outcomes).toHaveLength(1)
    expect(jobs.enqueue.mock.calls[1]?.[1]).toMatchObject({ notices: [second] })
})
