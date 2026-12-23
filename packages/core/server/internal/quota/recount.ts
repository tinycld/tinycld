// Raw SQL runs no hook, so its rows are not in the counters. The recount sums the rows again.
import {
    type Counter,
    type CounterDb,
    type CounterWrite,
    entryOf,
    isSumTooLarge,
    MAX_BYTES,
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

type Counted = Map<string, number>

const addTo = (counted: Counted, entry: string, bytes: number) =>
    counted.set(entry, Math.min((counted.get(entry) ?? 0) + bytes, MAX_BYTES))

// `counterChanges` also takes a size below 0 as 0
const withSize = ({ sizeField }: StorageSource): Filter => ({ [sizeField]: { _gt: 0 } })

const bytesOf = ({ sizeField }: StorageSource) =>
    [{ fn: 'sum', field: sizeField, as: 'bytes' }] as const

async function readTotal(db: RecountDb, source: StorageSource): Promise<number> {
    try {
        const [sum] = await db.aggregate(source.collection, {
            where: withSize(source),
            measures: bytesOf(source),
        })
        return Number(sum?.values.bytes ?? 0)
    } catch (error) {
        if (isSumTooLarge(error)) return MAX_BYTES
        throw error
    }
}

/** The bytes of each of `owners` in one collection. */
async function readOwners(
    db: RecountDb,
    source: StorageSource,
    ownerField: string,
    owners: readonly string[]
): Promise<[owner: string, bytes: number][]> {
    try {
        const groups = await db.aggregate(source.collection, {
            where: { ...withSize(source), [ownerField]: { _in: owners } },
            groupBy: [ownerField],
            measures: bytesOf(source),
        })
        return groups.map(({ group, values }) => [String(group[0]), Number(values.bytes ?? 0)])
    } catch (error) {
        if (!isSumTooLarge(error)) throw error
        if (owners.length === 1) return [[owners[0], MAX_BYTES]]
        // The error does not name the owner, and the others need their exact sum
        const middle = Math.ceil(owners.length / 2)
        return [
            ...(await readOwners(db, source, ownerField, owners.slice(0, middle))),
            ...(await readOwners(db, source, ownerField, owners.slice(middle))),
        ]
    }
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

// Each function below runs in one transaction `db` with its sums and its writes, so no write comes between. They are
// more than one, because a transaction has 1 s and holds the only writer.

/** Corrects the total of a package. */
export async function recountTotal(
    db: RecountDb,
    pkg: string,
    sources: readonly StorageSource[]
): Promise<Correction[]> {
    const total = entryOf(pkg, null)
    const counted: Counted = new Map()
    for (const source of sources) addTo(counted, total, await readTotal(db, source))
    return correct(db, pkg, [total], counted)
}

/** Corrects the counters of the next users after the id `after`. `last` is null when there are no more users. */
export async function recountOwners(
    db: RecountDb,
    pkg: string,
    sources: readonly StorageSource[],
    after: string
): Promise<{ corrections: Correction[]; last: string | null }> {
    const users = await db.find('users', {
        where: { id: { _gt: after } },
        orderBy: [{ field: 'id', direction: 'asc' }],
        limit: OWNERS_PER_READ,
    })
    if (users.length === 0) return { corrections: [], last: null }
    const ids = users.map(({ id }) => id)
    const counted: Counted = new Map()
    for (const source of sources) {
        if (source.ownerField === undefined) continue
        for (const [owner, bytes] of await readOwners(db, source, source.ownerField, ids)) {
            addTo(counted, entryOf(pkg, owner), bytes)
        }
    }
    const entries = ids.map(id => entryOf(pkg, id))
    const corrections = await correct(db, pkg, entries, counted)
    // One more transaction would only find that no users remain
    return { corrections, last: ids.length < OWNERS_PER_READ ? null : ids[ids.length - 1] }
}
