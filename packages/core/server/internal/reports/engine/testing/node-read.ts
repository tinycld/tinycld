import { fold, natural } from '@ferrobase/client/text'
import { failureOf } from '@tinycld/core/server/internal/reports/engine/failure'
import type { Read, StreamOptions } from '@tinycld/core/server/internal/reports/engine/read'
import {
    isFragment,
    type Shape,
    type Statement,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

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

function plainShape(shape: Shape, visible: Visible): PlainStatement {
    if (shape.type === 'alias') return { text: quoted(shape.name), values: [] }
    if (shape.type === 'field') return { text: quoted(shape.field), values: [] }
    if (shape.type === 'table') {
        const name = tableName(shape.collection)
        const ids = visible[shape.collection]
        if (!ids) return { text: name, values: [] }
        const text = `(SELECT * FROM ${name} WHERE id IN (SELECT value FROM json_each(?)))`
        return { text, values: [JSON.stringify(ids)] }
    }
    const isList = shape.type === 'list'
    const pieces = (isList ? shape.items : shape.parts).map(part =>
        isFragment(part) ? plainShape(part.shape, visible) : { text: '?', values: [part] }
    )
    // The server puts a space between two pieces too
    const text = isList
        ? pieces.map(piece => piece.text).join(shape.separator)
        : shape.strings.map((one, index) => `${one} ${pieces[index]?.text ?? ''}`).join(' ')
    return { text, values: pieces.flatMap(piece => piece.values) }
}

export const plainStatement = ({ shape }: Statement, visible: Visible = {}) =>
    plainShape(shape, visible)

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
    function prepared(statement: Statement) {
        for (const collection of collectionsOf(statement.shape)) seen.add(collection)
        const { text, values } = plainStatement(statement, visible)
        return { run: db.prepare(text), values: values.map(boundOf) }
    }
    return {
        async all<R>(statement: Statement) {
            try {
                const { run, values } = prepared(statement)
                return run.all(...values) as R[]
            } catch (error) {
                throw failureOf(error)
            }
        },
        async *stream<R>(statement: Statement, { batch: most }: StreamOptions) {
            try {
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
