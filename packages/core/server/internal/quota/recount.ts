// Raw SQL runs no hook, so its rows are not in the counters. The recount sums the rows again.
import {
    type Counter,
    type CounterDb,
    type CounterWrite,
    entryOf,
    MAX_FILTER_VALUES,
    newCounter,
    type StorageSource,
} from '@tinycld/core/server/internal/quota/usage'

type Filter = Record<string, { readonly _gt: number } | { readonly _in: readonly string[] }>

/** The part of a transaction with full authority that the recount uses. */
export interface RecountDb extends CounterDb {
    find(
        collection: 'core/storage_usage',
        query: { readonly where: { readonly entry: { readonly _in: readonly string[] } } }
    ): Promise<Counter[]>
    find(
        collection: 'users',
        query: {
            readonly where: { readonly id: { readonly _gt: string } }
            readonly orderBy: readonly [{ readonly field: 'id'; readonly direction: 'asc' }]
            readonly limit: number
        }
    ): Promise<{ readonly id: string }[]>
    aggregate(
        collection: string,
        query: {
            readonly where: Filter
            readonly groupBy?: readonly string[]
            readonly measures: readonly [
                { readonly fn: 'sum'; readonly field: string; readonly as: 'bytes' },
            ]
        }
    ): Promise<{ readonly group: readonly unknown[]; readonly values: Record<string, unknown> }[]>
}

/** A counter that was wrong. `stored` is null when there was none. */
export interface Correction {
    entry: string
    stored: number | null
    counted: number
}

// The filter of the owners also has the size
const OWNERS_PER_READ = MAX_FILTER_VALUES - 1

/** The bytes of each owner of `owners`, or of all rows, by the entry of the counter. */
async function sum(
    db: RecountDb,
    pkg: string,
    sources: readonly StorageSource[],
    owners: readonly string[] | null
) {
    const counted = new Map<string, number>()
    for (const { collection, sizeField, ownerField } of sources) {
        if (owners !== null && ownerField === undefined) continue
        const byOwner = owners !== null && ownerField !== undefined
        const groups = await db.aggregate(collection, {
            // `counterChanges` also takes a size below 0 as 0
            where: { [sizeField]: { _gt: 0 }, ...(byOwner && { [ownerField]: { _in: owners } }) },
            ...(byOwner && { groupBy: [ownerField] }),
            measures: [{ fn: 'sum', field: sizeField, as: 'bytes' }],
        })
        for (const { group, values } of groups) {
            const entry = entryOf(pkg, byOwner ? String(group[0]) : null)
            counted.set(entry, (counted.get(entry) ?? 0) + Number(values.bytes ?? 0))
        }
    }
    return counted
}

async function correct(
    db: RecountDb,
    pkg: string,
    entries: readonly string[],
    counted: ReadonlyMap<string, number>
): Promise<Correction[]> {
    const found = await db.find('core/storage_usage', { where: { entry: { _in: entries } } })
    const counters = new Map(found.map(counter => [counter.entry, counter]))
    // Core does not check the limit of a write that changes `recounted`
    const recounted = Date.now()
    const corrections: Correction[] = []
    const writes: CounterWrite[] = []
    for (const entry of entries) {
        const counter = counters.get(entry)
        const bytes = counted.get(entry) ?? 0
        if (bytes === (counter?.bytes ?? 0)) continue
        corrections.push({ entry, stored: counter?.bytes ?? null, counted: bytes })
        if (counter === undefined) {
            const record = { ...newCounter(pkg, entry, bytes), recounted }
            writes.push({ create: 'core/storage_usage', record })
        } else {
            const set = { bytes, recounted }
            writes.push({ update: 'core/storage_usage', id: counter.id, set })
        }
    }
    if (writes.length > 0) await db.batch(writes)
    return corrections
}

/** Corrects the counters of a package. The sum and the write are in the transaction `db`, so no write comes between. */
export async function recountPackage(
    db: RecountDb,
    pkg: string,
    sources: readonly StorageSource[]
): Promise<Correction[]> {
    const total = await sum(db, pkg, sources, null)
    const corrections = await correct(db, pkg, [entryOf(pkg, null)], total)
    let last = ''
    // Not one read for all owners: an aggregate gives at most 1,000 groups
    while (true) {
        const users = await db.find('users', {
            where: { id: { _gt: last } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: OWNERS_PER_READ,
        })
        if (users.length === 0) return corrections
        const ids = users.map(({ id }) => id)
        const entries = ids.map(id => entryOf(pkg, id))
        const counted = await sum(db, pkg, sources, ids)
        corrections.push(...(await correct(db, pkg, entries, counted)))
        last = ids[ids.length - 1]
    }
}
