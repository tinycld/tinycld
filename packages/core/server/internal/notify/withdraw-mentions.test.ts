import { bindNotifications, type NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// The work of the job with a real database has its tests in `server/comments/index.test.ts`. These are the tries, the
// time of a run and the reads, with a database of the test.

const TRIES = 12
const PAYLOAD = {
    collection: 'widgets/comments',
    type: 'comment_mention',
    target: { collection: 'widgets/notes', id: 'plan' },
}
const JOB = 'widgets.notify.withdraw-mentions'

type Run = (context: { payload: unknown; job: { attempt: number }; db: unknown }) => Promise<void>

function withdrawJob() {
    const jobs = new Map<string, { run: Run; attempts: number | undefined }>()
    const log = { error: vi.fn() }
    const enqueue = vi.fn(
        async (_name: string, _payload: { after?: string }, _options: { key: string }) => 'id'
    )
    const define = (name: string, run: Run, options?: { attempts?: number }) =>
        jobs.set(name, { run, attempts: options?.attempts })
    const server = { jobs: { define, enqueue }, log, newId: () => 'id', push: {} }
    bindNotifications(server as unknown as NotifyServer, 'widgets')
    const job = jobs.get(JOB)
    if (job === undefined) throw new Error('no job')
    const run = (db: unknown, attempt = 1, payload: object = PAYLOAD) =>
        job.run({ payload, job: { attempt }, db })
    return { attempts: job.attempts, log, enqueue, run }
}

/** Mentions of comments that are all there. Each read of them takes `readMs`. */
function presentMentions(count: number, readMs: number) {
    const all = Array.from({ length: count }, (_, at) => {
        const id = String(at).padStart(6, '0')
        return { id, comment_id: `c${id}`, mentioned_user: 'ann' }
    })
    const looked: string[] = []
    const transaction = vi.fn()
    // A read in a transaction has no limit
    const find = async (_address: string, query: { where: object; limit?: number }) => {
        const { where, limit = count } = query
        vi.advanceTimersByTime(readMs)
        const after = JSON.stringify(where).match(/"_gt":"(\d+)"/)?.[1] ?? ''
        const first = after === '' ? 0 : Number(after) + 1
        return all.slice(first, first + limit)
    }
    const aggregate = async (_address: string, { where }: { where: { id: { _in: string[] } } }) => {
        looked.push(...where.id._in)
        return where.id._in.map(id => ({ group: [id], values: { rows: 1 } }))
    }
    return { db: { find, aggregate, transaction }, looked, transaction }
}

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
})

test('the job has tries for more than three hours', () => {
    expect(withdrawJob().attempts).toBe(TRIES)
})

test('only the last try writes to the log which mentions stay', async () => {
    const { run, log } = withdrawJob()
    const fails = () => Promise.reject(new Error('the disk is full'))
    const db = { find: fails, aggregate: fails }
    await expect(run(db, TRIES - 1)).rejects.toThrow('the disk is full')
    expect(log.error).not.toHaveBeenCalled()
    await expect(run(db, TRIES)).rejects.toThrow('the disk is full')
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
        'notify.withdraw-mentions',
        expect.stringContaining('daily check'),
        { package: 'widgets', ...PAYLOAD }
    )
})

test('mentions whose comments are there need no transaction', async () => {
    const { run, enqueue } = withdrawJob()
    const { db, looked, transaction } = presentMentions(20_000, 0)
    await run(db)
    expect(new Set(looked).size).toBe(20_000)
    expect(transaction).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
})

test('a comment that comes between the read and the delete keeps its notification', async () => {
    const { run } = withdrawJob()
    const { db } = presentMentions(2, 0)
    const batch = vi.fn(async (_operations: { delete: string; id: string }[]) => {})
    let isBack = false
    const reads = {
        find: db.find,
        aggregate: async (address: string, { where }: { where: object }) => {
            const text = JSON.stringify(where)
            const ids: string[] = JSON.parse(text.match(/"_in":(\[[^\]]*\])/)?.[1] ?? '[]')
            // Each notification is there. Of the comments, only the first one comes back
            const isThere = (id: string) =>
                address === 'core/notifications' || (isBack && id === 'c000000')
            return ids.filter(isThere).map(id => ({ group: [id], values: { rows: 1 } }))
        },
    }
    const transaction = async (work: (tx: object) => Promise<number>) => {
        isBack = true
        // Ferrobase stores the result with the key, as JSON
        expect(await work({ ...reads, batch })).toBe(1)
    }
    await run({ ...reads, transaction })
    expect(batch.mock.calls.flatMap(([operations]) => operations)).toEqual([
        { delete: 'core/notifications', id: expect.any(String) },
        { delete: 'core/comment_mentions', id: '000001' },
    ])
})

test('each page of an attempt has a key of its own, and the next attempt has others', async () => {
    const { run } = withdrawJob()
    const { db } = presentMentions(250, 0)
    const keys: string[] = []
    const transaction = async (_work: unknown, { key }: { key: string }) => keys.push(key)
    const gone = { find: db.find, aggregate: async () => [], transaction }
    await run(gone, 1)
    // The transaction can keep a mention, so the next attempt can have the same ids
    await run(gone, 2)
    expect(keys).toHaveLength(6)
    expect(new Set(keys).size).toBe(6)
    for (const key of keys) expect(key).toMatch(/^[\w-]{16,64}$/)
})

test('a run stops in time, and the next one goes on from there', async () => {
    const { run, enqueue } = withdrawJob()
    const { db, looked } = presentMentions(2000, 1000)
    let payload: object | undefined = PAYLOAD
    let runs = 0
    while (payload !== undefined && runs < 10) {
        enqueue.mockClear()
        await run(db, 1, payload)
        runs += 1
        const [next] = enqueue.mock.calls
        payload = next?.[1]
        if (next === undefined) break
        expect(next[0]).toBe(JOB)
        // Another run can wait at another place: with one key for both, Ferrobase would drop the second one
        expect(next[2].key).toContain(next[1].after)
    }
    expect(runs).toBeGreaterThan(2)
    expect(payload).toBeUndefined()
    expect(looked).toHaveLength(2000)
    expect(new Set(looked).size).toBe(2000)
})
