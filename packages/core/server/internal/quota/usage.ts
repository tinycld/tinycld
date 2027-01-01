// The counters of the bytes that a package stores. This code runs with the objects of that package, so it does not
// reach `ferrobase:server`.
import type { AggregateDb, ReadDb } from 'ferrobase:server'

/** What `bytesByUser` reads with: the transaction of the recount, with full authority. */
export type BytesDb = ReadDb & AggregateDb

export interface StorageSource {
    /** The name of the package that calls. */
    package: string
    /** The address of a collection of the package or of a required peer. The bytes count for `package`. */
    collection: string
    /** An `int` field with the bytes of the record. */
    sizeField: string
    /** The relation to the user who owns the bytes. Without it the data is shared: only the organization has a limit for it. */
    ownerField?: string
    /**
     * Only for a collection of a peer, and in place of `ownerField`: the bytes of each of `ids`, at most 99 users, when no
     * one field of a row says whose they are. A user with no bytes can be absent. The total does not use it: it is the sum
     * of `sizeField` of the collection. It runs in the transaction of the recount, which has 1 s of CPU time and holds the
     * only writer, so read with a fixed number of calls, each with a limit. A user who is not in `ids`, or a number that
     * is below 0 or not whole, is an error: the part of the recount fails and the job runs again. A number above
     * `Number.MAX_SAFE_INTEGER` counts as that number.
     */
    bytesByUser?: (db: BytesDb, ids: readonly string[]) => Promise<ReadonlyMap<string, number>>
}

type Values = Readonly<Record<string, unknown>>

/** `record` is null for a delete, `old` is null for a create. */
export interface Change {
    readonly record: Values | null
    readonly old: Values | null
}

export interface Counter {
    readonly id: string
    readonly entry: string
    readonly bytes: number
}

export type CounterWrite =
    | {
          readonly create: 'core/storage_usage'
          readonly record: {
              entry: string
              package: string
              user: string | null
              bytes: number
              recounted?: number
          }
      }
    | {
          readonly update: 'core/storage_usage'
          readonly id: string
          readonly set: { bytes: number; recounted?: number }
      }

/** A read of the counters. A counter has one row, so `limit` is the number of names. */
export interface CounterQuery {
    readonly where: { readonly entry: { readonly _in: readonly string[] } }
    readonly fields: readonly ['entry', 'bytes']
    readonly limit: number
}

/** The part of a `db` with full authority that the counters use. */
export interface CounterDb {
    find(collection: 'core/storage_usage', query: CounterQuery): Promise<Counter[]>
    batch(operations: readonly CounterWrite[]): Promise<void>
}

export type LogLine = (context: string, message: string, extra: Record<string, unknown>) => void

// Ferrobase permits this many values in one filter
export const MAX_FILTER_VALUES = 100

// The largest value of an `int` field. A client gives the size, so one user can reach it. A counter stops there: an error
// would stop the writes of all.
export const MAX_BYTES = Number.MAX_SAFE_INTEGER

/** Ferrobase refuses to give a sum above `MAX_BYTES`. */
export const isSumTooLarge = (error: unknown) =>
    error instanceof Error && 'code' in error && error.code === 'aggregate_overflow'

/** The refusal of the check of the limit. Its message is for the user. */
export const isStorageFull = (error: unknown): error is Error =>
    error instanceof Error && 'reason' in error && error.reason === 'storage_full'

/** The name of a counter. With no user it is the total of the package. */
export const entryOf = (pkg: string, user: string | null) => `${pkg}:${user ?? ''}`

export function newCounter(pkg: string, entry: string, bytes: number) {
    return { entry, package: pkg, user: entry.slice(entryOf(pkg, null).length) || null, bytes }
}

function fieldOf(row: Values, name: string, { collection }: StorageSource) {
    // A record has each field of its collection, also a null one. With a wrong name nothing would be counted.
    if (!Object.hasOwn(row, name)) {
        throw new Error(`the storage of ${collection} names "${name}", which is no field of it`)
    }
    return row[name]
}

/** The change of each counter for the changes of one collection. The total is first. */
export function counterChanges(
    source: StorageSource,
    changes: readonly Change[]
): Map<string, number> {
    const total = entryOf(source.package, null)
    const counters = new Map([[total, 0]])
    const add = (entry: string, bytes: number) =>
        counters.set(entry, (counters.get(entry) ?? 0) + bytes)
    const count = (row: Values | null, sign: 1 | -1) => {
        if (row === null) return
        const size = fieldOf(row, source.sizeField, source)
        const owner = source.ownerField ? fieldOf(row, source.ownerField, source) : null
        // With a size below 0, a client could make room for itself
        const bytes = typeof size === 'number' && size > 0 ? size * sign : 0
        add(total, bytes)
        if (typeof owner === 'string') add(entryOf(source.package, owner), bytes)
    }
    for (const { record, old } of changes) {
        count(old, -1)
        count(record, 1)
    }
    return counters
}

async function readCounters(db: CounterDb, entries: readonly string[]) {
    const counters = new Map<string, Counter>()
    for (let start = 0; start < entries.length; start += MAX_FILTER_VALUES) {
        const _in = entries.slice(start, start + MAX_FILTER_VALUES)
        const found = await db.find('core/storage_usage', {
            where: { entry: { _in } },
            fields: ['entry', 'bytes'],
            limit: MAX_FILTER_VALUES,
        })
        for (const counter of found) counters.set(counter.entry, counter)
    }
    return counters
}

/** Writes the counters for the changes of one collection. Core refuses the write of a counter that passes its limit. */
export async function countChanges(
    db: CounterDb,
    source: StorageSource,
    changes: readonly Change[],
    warn: LogLine
): Promise<void> {
    const changed = [...counterChanges(source, changes)].filter(([, bytes]) => bytes !== 0)
    if (changed.length === 0) return
    const total = entryOf(source.package, null)
    const entries = changed.map(([entry]) => entry)
    const counters = await readCounters(db, entries)
    const writes = changed.flatMap(([entry, change]): CounterWrite[] => {
        const counter = counters.get(entry)
        const sum = (counter?.bytes ?? 0) + change
        const bytes = Math.min(Math.max(0, sum), MAX_BYTES)
        // The counter of a user goes away with the user. A total never goes away.
        const isOfGoneUser = counter === undefined && change < 0 && entry !== total
        if (bytes !== sum && !isOfGoneUser) {
            // The recount corrects it
            warn('quota.count', 'a counter of the storage is not exact', { entry, sum })
        }
        if (counter !== undefined) {
            return [{ update: 'core/storage_usage', id: counter.id, set: { bytes } }]
        }
        // A new counter could name a user who is gone
        if (change < 0) return []
        const record = newCounter(source.package, entry, bytes)
        return [{ create: 'core/storage_usage', record }]
    })
    // The total is the first write, so the limit of the organization is the first check
    await db.batch(writes)
}
