import { type Collection, createCollection, createLiveQueryCollection } from '@tanstack/db'
import { expect, onTestFinished, test, vi } from 'vitest'

// The retry of a failed read is `reload()` of its live query (`useUserPreference`). TanStack DB had a defect where a
// query that recovered kept its rows hidden, so these tests hold the behavior that the screens need.

interface Item {
    id: string
}
const ROWS: Item[] = [{ id: 'first' }, { id: 'second' }]

/** A store that asks for the rows of each query, as those of Ferrobase. The load with the number `failing` fails. */
function sourceThatFails(failing: number) {
    let loads = 0
    return createCollection<Item, string>({
        id: `source-${failing}`,
        getKey: row => row.id,
        syncMode: 'on-demand',
        sync: {
            sync: ({ begin, write, commit, markReady }) => {
                markReady()
                return {
                    loadSubset: async () => {
                        loads += 1
                        if (loads === failing) throw new Error('refused')
                        begin()
                        for (const value of ROWS) write({ type: 'insert', value })
                        commit()
                    },
                }
            },
        },
    })
}

/** A mounted query: it has a subscriber, as with `useLiveQuery`. */
function mounted(source: Collection<Item, string>) {
    const query = createLiveQueryCollection({
        query: q => q.from({ row: source }),
        startSync: true,
    })
    const subscription = query.subscribeChanges(() => {})
    onTestFinished(() => subscription.unsubscribe())
    return query
}

const idsOf = (query: ReturnType<typeof mounted>) => query.toArray.map(row => row.id).sort()

test('reload() shows the rows of a query whose first load failed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const source = sourceThatFails(1)
    const failed = mounted(source)
    await expect(failed.preload()).rejects.toBeDefined()
    expect(failed.toArray).toEqual([])

    const healthy = mounted(source)
    await healthy.preload()
    expect(idsOf(healthy)).toEqual(['first', 'second'])

    await failed.reload()
    await vi.waitFor(() => expect(idsOf(failed)).toEqual(['first', 'second']))
    expect(failed.status).toBe('ready')
    // The other reader of the same store kept its rows
    expect(healthy.status).toBe('ready')
    expect(idsOf(healthy)).toEqual(['first', 'second'])
})
