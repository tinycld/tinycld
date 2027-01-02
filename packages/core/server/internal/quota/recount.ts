// Raw SQL runs no hook, so its rows are not in the counters. The recount sums the rows again, also the raw SQL and the collections of a peer.
import type { Address } from 'ferrobase:server'
import {
    type BytesDb,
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
    aggregate(
        collection: Address,
        query: {
            readonly where: Filter
            // With no collection known, `id` is the one field name that the types of `ferrobase:server` take. A wider
            // type here would not take the real `db`, so the names of the fields of a source are cast to it
            readonly groupBy?: readonly 'id'[]
            readonly measures: readonly [
                { readonly fn: 'sum'; readonly field: 'id'; readonly as: 'bytes' },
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

/** The most users of `recountOwners`. The filter of the owners also has the size. */
export const OWNERS_PER_READ = MAX_FILTER_VALUES - 1

type Counted = Map<string, number>

const addTo = (counted: Counted, entry: string, bytes: number) =>
    counted.set(entry, Math.min((counted.get(entry) ?? 0) + bytes, MAX_BYTES))

// `counterChanges` also takes a size below 0 as 0
const withSize = ({ sizeField }: StorageSource): Filter => ({ [sizeField]: { _gt: 0 } })

const bytesOf = ({ sizeField }: StorageSource) =>
    [{ fn: 'sum', field: sizeField as 'id', as: 'bytes' }] as const

const addressOf = ({ collection }: StorageSource) => collection as Address

async function readTotal(db: RecountDb, source: StorageSource): Promise<number> {
    try {
        const [sum] = await db.aggregate(addressOf(source), {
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
        const groups = await db.aggregate(addressOf(source), {
            where: { ...withSize(source), [ownerField]: { _in: owners } },
            groupBy: [ownerField as 'id'],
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

/** The answer of `bytesByUser`, which is code of a package, so core checks it. */
async function askOwners(
    db: RecountDb,
    { collection }: StorageSource,
    bytesByUser: NonNullable<StorageSource['bytesByUser']>,
    ids: readonly string[]
): Promise<[owner: string, bytes: number][]> {
    // The transaction of the job is a whole `Tx`. `RecountDb` names only what core itself calls
    const answer = [...(await bytesByUser(db as unknown as BytesDb, ids))]
    const asked = new Set(ids)
    for (const [owner, bytes] of answer) {
        // A user of another part would lose these bytes at that part, or keep a wrong counter
        if (!asked.has(owner)) {
            throw new Error(`bytesByUser of ${collection} gave a user who was not asked for`)
        }
        if (!Number.isInteger(bytes) || bytes < 0) {
            throw new Error(
                `bytesByUser of ${collection} gave ${bytes}, which is no count of bytes`
            )
        }
    }
    return answer
}

/** The bytes of users in one source, or nothing for shared data. */
async function ownersOf(
    db: RecountDb,
    source: StorageSource,
    ids: readonly string[]
): Promise<[owner: string, bytes: number][]> {
    if (source.bytesByUser) return askOwners(db, source, source.bytesByUser, ids)
    if (source.ownerField) return readOwners(db, source, source.ownerField, ids)
    return []
}

async function correct(
    db: RecountDb,
    pkg: string,
    entries: readonly string[],
    counted: ReadonlyMap<string, number>
): Promise<Correction[]> {
    const found = await db.find('core/storage_usage', {
        where: { entry: { _in: entries } },
        fields: ['entry', 'bytes'],
        limit: MAX_FILTER_VALUES,
    })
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

/**
 * Corrects the counters of these users, at most `OWNERS_PER_READ`. The list of the ids can be older than the transaction:
 * - A user who came after it is not in it, and needs no correction for the own collections: the hooks counted their writes.
 *   The bytes of a peer come at the next recount. Only the recount counts raw SQL and the collections of a peer.
 * - A user who is gone has no row and no counter, because the relations of both follow the delete. So the sum is 0, and
 *   nothing is written.
 */
export async function recountOwners(
    db: RecountDb,
    pkg: string,
    sources: readonly StorageSource[],
    ids: readonly string[]
): Promise<Correction[]> {
    const counted: Counted = new Map()
    for (const source of sources) {
        for (const [owner, bytes] of await ownersOf(db, source, ids)) {
            addTo(counted, entryOf(pkg, owner), bytes)
        }
    }
    const entries = ids.map(id => entryOf(pkg, id))
    return correct(db, pkg, entries, counted)
}
