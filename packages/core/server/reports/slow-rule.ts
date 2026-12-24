import type { CompiledSchema } from '@ferrobase/client/schema'

type Pairs = Readonly<Record<string, unknown>>

/** An `exists` of a compiled rule. A pair has a field of the other collection, and what it must be equal to. */
interface Exists {
    readonly _collection: string
    readonly _on: Pairs
    readonly _through?: { readonly _on: Pairs }
}

const isObject = (value: unknown): value is Pairs => typeof value === 'object' && value !== null

function existsIn(rule: unknown): Exists[] {
    if (!isObject(rule)) return []
    if ('_exists' in rule) return [rule._exists as Exists]
    return Object.values(rule).flatMap(existsIn)
}

/** The pairs with a field of the row: the field of the other collection, and the field of the row. */
const rowPairs = (pairs: Pairs = {}) =>
    Object.entries(pairs).flatMap(([other, value]) =>
        isObject(value) && typeof value._field === 'string' ? [[other, value._field] as const] : []
    )

function storageOf({ collections }: CompiledSchema, collection: string, field: string) {
    if (field === 'id') return 'text'
    const type = collections[collection]?.fields[field]?.type
    if (type === undefined || type === 'real' || type === 'json') return type
    return type === 'int' || type === 'date' || type === 'bool' ? 'integer' : 'text'
}

/**
 * Why the read rule of a collection stops the indexes in a SQL read as a user, or null when it does not. The server makes
 * a plain filter only from an `exists` with one field of the row, compared with a field that is stored in the same way.
 * Each other `exists` with a field of the row stays a subquery for each row, and no filter of a report gets to an index.
 *
 * It reads the rule and not a query plan: the server leaves out a part that is known for the reader, so the plan of a
 * reader with no grant can hide a slow part. It does not know the type of a field of another package, and takes it as
 * the same type.
 */
export function slowRuleOf(
    { compiled }: { readonly compiled: CompiledSchema },
    collection: string
) {
    const own = compiled.collections[collection]
    if (!own) throw new Error(`The schema has no collection "${collection}"`)
    // Only the built-in collection `audit` can have this rule. It reads the rule of the record that a row is about
    if (own.rules.read && '_auditTarget' in own.rules.read)
        return `The read rule of "${collection}" reads the record of each row`
    for (const { _collection, _on, _through } of existsIn(own.rules.read)) {
        const start = `The read rule of "${collection}" has an exists on "${_collection}"`
        const pairs = rowPairs(_on)
        const fields = [...pairs, ...rowPairs(_through?._on)].map(([, field]) => field)
        if (fields.length === 0) continue
        if (fields.length > 1)
            return `${start} with ${fields.length} fields of the row: ${fields.join(', ')}`
        const [pair] = pairs
        if (!pair) return `${start} with a field of the row in its "through": ${fields[0]}`
        const [other, field] = pair
        const stored = storageOf(compiled, collection, field)
        const otherStored = storageOf(compiled, _collection, other) ?? stored
        if (stored !== otherStored || (stored !== 'text' && stored !== 'integer'))
            return `${start} that compares ${other} (${otherStored}) with ${field} (${stored})`
    }
    return null
}
