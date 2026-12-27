import { fold, natural } from '@ferrobase/client/text'
import { failureOf } from '@tinycld/core/server/internal/reports/engine/failure'
import type { Read, StreamOptions } from '@tinycld/core/server/internal/reports/engine/read'
import {
    type FieldFilter,
    isFragment,
    type Shape,
    type Statement,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { type FiltersOf, Priors } from '@tinycld/core/server/internal/reports/engine/sql/priors'

type Bound = null | string | number | bigint

/** What the engine uses of a `DatabaseSync` of Node. The code of the server does not import Node. */
export interface NodeDatabase {
    prepare(text: string): {
        all(...values: Bound[]): unknown[]
        iterate(...values: Bound[]): Iterable<unknown>
    }
    function(
        name: string,
        options: { deterministic: boolean },
        run: (value: unknown) => string | null
    ): void
}

/** The text of a statement with a `?` for each value. Only for a test. */
export interface PlainStatement {
    text: string
    values: Value[]
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
const tableName = (collection: string) => quoted(collection.replace('/', '_'))

/** The ids that the reader may see, by collection. A collection that is not here has no hidden row. */
export type Visible = Readonly<Record<string, readonly string[]>>

/** The server refuses a filter above its limits: each value, each field and each operator is a node. */
function checkFilters(filters: readonly FieldFilter[]) {
    const nodes = filters.flatMap(({ values, start, end }) => [
        values ? 2 + values.length : 0,
        ...[start, end].map(side => (side === undefined ? 0 : 3)),
        // The operator around two sides
        start === undefined || end === undefined ? 0 : 1,
    ])
    const isLong = filters.some(({ values = [] }) => values.length > 100)
    if (isLong || nodes.reduce((sum, count) => sum + count, 1) > 256)
        throw new Error('invalid_request: the server refuses this filter')
}

const KINDS: Readonly<Record<string, string>> = {
    string: "('text')",
    number: "('integer', 'real')",
    boolean: "('integer')",
}

/** The filter that the server puts beside the read rule. For it, a value is never equal to one of another kind. */
function filterText({ field, values, start, end }: FieldFilter): PlainStatement {
    const name = quoted(field)
    const kinds = new Set(values?.map(value => typeof value))
    if (kinds.size > 1) throw new Error('a list of a filter has values of one kind')
    const ofKind = [...kinds].map(kind => `typeof(${name}) IN ${KINDS[kind]} AND `).join('')
    const tests = [
        ...(values
            ? [{ text: `${ofKind}${name} IN (${values.map(() => '?').join(', ')})`, values }]
            : []),
        ...(start === undefined ? [] : [{ text: `${name} >= ?`, values: [start] }]),
        ...(end === undefined ? [] : [{ text: `${name} < ?`, values: [end] }]),
    ]
    const text = tests.map(test => test.text).join(' AND ')
    return { text: `(${text})`, values: tests.flatMap(test => test.values) }
}

/** The rows of a table that pass the filters, or the table itself. The server makes one read for each set too. */
function plainTable(collection: string, sets: readonly FieldFilter[][], ids?: readonly string[]) {
    const name = tableName(collection)
    const rule = ids && {
        text: 'id IN (SELECT value FROM json_each(?))',
        values: [JSON.stringify(ids)],
    }
    if (sets.length === 0 && !rule) return { text: name, values: [] }
    const reads = (sets.length > 0 ? sets : [[]]).map(filters => {
        checkFilters(filters)
        const tests = [...filters.map(filterText), ...(rule ? [rule] : [])]
        const text = `SELECT * FROM ${name} WHERE ${tests.map(test => test.text).join(' AND ')}`
        return { text, values: tests.flatMap(test => test.values) }
    })
    const isUnion = reads.length > 1
    const text = `(${reads.map(read => read.text).join(' UNION ALL ')}${isUnion ? ' LIMIT -1' : ''})`
    return { text, values: reads.flatMap(read => read.values) }
}

function plainShape(shape: Shape, visible: Visible, filtersOf: FiltersOf): PlainStatement {
    if (shape.type === 'alias') return { text: quoted(shape.name), values: [] }
    if (shape.type === 'field') return { text: quoted(shape.field), values: [] }
    if (shape.type === 'table') {
        return plainTable(shape.collection, filtersOf(shape), visible[shape.collection])
    }
    const isList = shape.type === 'list'
    const pieces = (isList ? shape.items : shape.parts).map(part =>
        isFragment(part)
            ? plainShape(part.shape, visible, filtersOf)
            : { text: '?', values: [part] }
    )
    // The server puts a space between two pieces too
    const text = isList
        ? pieces.map(piece => piece.text).join(shape.separator)
        : shape.strings.map((one, index) => `${one} ${pieces[index]?.text ?? ''}`).join(' ')
    return { text, values: pieces.flatMap(piece => piece.values) }
}

/** Without `priors`, a table has no filter: the text is what the engine wrote. */
export const plainStatement = ({ shape }: Statement, visible: Visible = {}, priors?: Priors) =>
    plainShape(shape, visible, priors?.reader() ?? (() => []))

// Node binds each number as a real one, and the server binds a whole number as an integer
function boundOf(value: Value): Bound {
    if (typeof value === 'boolean') return value ? 1n : 0n
    return Number.isSafeInteger(value) ? BigInt(value as number) : value
}

const collectionsOf = (shape: Shape): string[] => {
    if (shape.type === 'table') return [shape.collection]
    if (shape.type === 'list') return shape.items.flatMap(item => collectionsOf(item.shape))
    if (shape.type !== 'text') return []
    return shape.parts.flatMap(part => (isFragment(part) ? collectionsOf(part.shape) : []))
}

// The functions of the server fail for a real number, so a statement gives them only a text
const ofText = (run: (text: string | null) => string | null) => (value: unknown) => {
    if (value === null || typeof value === 'string') return run(value)
    throw new TypeError('the function takes a text')
}

/** The databases that have the functions. */
const known = new WeakSet<NodeDatabase>()

/** The read of the engine on a database of Node, as one reader. The server has the functions `fold` and `natural` too. */
export function nodeRead(db: NodeDatabase, visible: Visible = {}): Read {
    // A second definition fails while a statement is open, also one that failed itself
    if (!known.has(db)) {
        db.function('fold', { deterministic: true }, ofText(fold))
        db.function('natural', { deterministic: true }, ofText(natural))
        known.add(db)
    }
    const seen = new Set<string>()
    const priors = new Priors()
    function prepared(statement: Statement) {
        for (const collection of collectionsOf(statement.shape)) seen.add(collection)
        const { text, values } = plainStatement(statement, visible, priors)
        return { run: db.prepare(text), values: values.map(boundOf) }
    }
    const readPriors = (statement: Statement) =>
        priors.load(statement, async prior => {
            const { run, values } = prepared(prior)
            return run.all(...values) as object[]
        })
    return {
        async all<R>(statement: Statement) {
            try {
                await readPriors(statement)
                const { run, values } = prepared(statement)
                return run.all(...values) as R[]
            } catch (error) {
                throw failureOf(error)
            }
        },
        async *stream<R>(statement: Statement, { batch: most }: StreamOptions) {
            try {
                await readPriors(statement)
                const { run, values } = prepared(statement)
                let batch: R[] = []
                for (const row of run.iterate(...values)) {
                    batch.push(row as R)
                    if (batch.length < most) continue
                    yield batch
                    batch = []
                }
                if (batch.length > 0) yield batch
            } catch (error) {
                throw failureOf(error)
            }
        },
        collections: () => [...seen].sort(),
    }
}
