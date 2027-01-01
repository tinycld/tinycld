import { bindNotifications, type NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { withdraw } from '@tinycld/core/server/internal/notify/withdraw'
import { expect, test } from 'vitest'

// A run of a job that Ferrobase cuts, and the run after it. With no key, Ferrobase knows a transaction by its place in
// the run. It runs the callback again: the same writes as those of the cut run are not made again, and other ones are new.
// The second run has fewer rows, so it writes other ones. `deliver.test.ts` has the withdraw with a real server.

const COUNT = 1000
const record = { collection: 'widgets/notes', id: 'plan' }
const idAt = (at: number) => `01${String(at).padStart(24, '0')}`

interface Query {
    where: unknown
    groupBy?: unknown
    limit?: number
}
interface Operation {
    delete: string
    id: string
}

/** The rows of the two collections in the memory, with the ids of `idAt`. */
function database() {
    const notifications = new Set(Array.from({ length: COUNT }, (_, at) => idAt(at)))
    const mentions = new Set(notifications)
    /** The writes that committed, by their place in the run. */
    const stored = new Map<number, string>()
    let cutAfter = 0
    let place = 0

    const idsIn = (all: Iterable<string>, where: unknown) => {
        const text = JSON.stringify(where)
        const bound = (name: string) => text.match(new RegExp(`"${name}":"([^"]*)"`))?.[1]
        const [first = '', last = '~', after = ''] = ['_gte', '_lt', '_gt'].map(bound)
        const some = text.match(/"id":\{"_in":(\[[^\]]*\])/)?.[1]
        const chosen = some === undefined ? undefined : new Set<string>(JSON.parse(some))
        return [...all].filter(
            id => id >= first && id < last && id > after && (chosen?.has(id) ?? true)
        )
    }
    const reads = {
        aggregate: async (address: string, { where, groupBy }: Query) => {
            // Each comment is gone. Each mention has a notification with another id, which the test does not need
            const ids = address === 'core/notifications' ? idsIn(notifications, where) : []
            if (groupBy !== undefined) return ids.map(id => ({ group: [id], values: { rows: 1 } }))
            return [{ group: [], values: { rows: ids.length, first: ids[0], last: ids.at(-1) } }]
        },
        find: async (_address: string, { where, limit }: Query) =>
            idsIn(mentions, where)
                .slice(0, limit)
                .map(id => ({ id, comment_id: `c${id}`, mentioned_user: 'ann' })),
    }
    const batch = async (operations: Operation[]) => {
        for (const { delete: address, id } of operations) {
            const rows = address === 'core/notifications' ? notifications : mentions
            if (!rows.delete(id)) throw new Error('not_found')
        }
    }
    const transaction = async (run: (tx: object) => Promise<void>) => {
        place += 1
        if (place > cutAfter) throw new Error('timeout: call')
        const writes: Operation[] = []
        await run({
            ...reads,
            batch: async (operations: Operation[]) => writes.push(...operations),
        })
        const text = JSON.stringify(writes)
        if (stored.get(place) === text) return
        await batch(writes)
        stored.set(place, text)
    }
    const startRun = (most: number) => {
        place = 0
        cutAfter = most
    }
    return { db: { ...reads, transaction } as never, notifications, mentions, startRun }
}

async function cutAndAgain(startRun: (most: number) => void, run: () => Promise<void>) {
    startRun(4)
    await expect(run()).rejects.toThrow('timeout: call')
    startRun(Number.POSITIVE_INFINITY)
    await run()
}

test('a second run deletes the notifications that the cut one left', async () => {
    const { db, notifications, startRun } = database()
    const payload = { record, userIds: null, until: Date.now() }
    await cutAndAgain(startRun, () => withdraw(payload, db))
    expect(notifications.size).toBe(0)
})

test('a second run deletes the mentions that the cut one left', async () => {
    const { db, mentions, startRun } = database()
    const jobs = new Map<string, (context: object) => Promise<void>>()
    const define = (name: string, run: (context: object) => Promise<void>) => jobs.set(name, run)
    const server = { jobs: { define }, log: { error: () => {} }, newId: () => 'id', push: {} }
    bindNotifications(server as unknown as NotifyServer, 'widgets')
    const run = jobs.get('widgets.notify.withdraw-mentions')
    if (run === undefined) throw new Error('no job')
    const payload = { collection: 'widgets/comments', type: 'comment_mention', target: record }
    await cutAndAgain(startRun, () => run({ payload, job: { attempt: 1 }, db }))
    expect(mentions.size).toBe(0)
})
