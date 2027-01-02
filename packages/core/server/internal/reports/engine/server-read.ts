import type { Fragment, Read as ServerRead } from 'ferrobase:server'
import { failureOf } from '@tinycld/core/server/internal/reports/engine/failure'
import type {
    Read,
    ReadOptions,
    StreamOptions,
} from '@tinycld/core/server/internal/reports/engine/read'
import {
    type FieldFilter,
    isFragment,
    type Shape,
    type Statement,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { type FiltersOf, Priors } from '@tinycld/core/server/internal/reports/engine/sql/priors'

/** The `where` of `read.table` for the filters of one read. */
const whereOf = (filters: readonly FieldFilter[]) => ({
    _and: filters.map(({ field, values, start, end }) => ({
        [field]: {
            ...(values && { _in: values }),
            ...(start !== undefined && { _gte: start }),
            ...(end !== undefined && { _lt: end }),
        },
    })),
})

/** The rows of a table: one read, or one for each part of a long list of values. */
function tableOf(
    read: ServerRead,
    filtersOf: FiltersOf,
    shape: Extract<Shape, { type: 'table' }>
): Fragment {
    const collection = shape.collection as Parameters<ServerRead['table']>[0]
    const [first, ...others] = filtersOf(shape).map(filters =>
        read.table(collection, whereOf(filters) as Parameters<ServerRead['table']>[1])
    )
    if (!first) return read.table(collection)
    if (others.length === 0) return first
    const parts = [first, ...others].map(part => read.sql`SELECT * FROM ${part}`)
    // Without the limit, SQLite writes the statement around it one time for each part, with all its joins
    return read.sql`(${read.join(parts, ' UNION ALL ')} LIMIT -1)`
}

/** A name is in many places of a statement, and each fragment of the server takes memory of the call. */
function nameOf(read: ServerRead, names: Map<string, Fragment>, name: string): Fragment {
    const made = names.get(name) ?? read.alias(name)
    names.set(name, made)
    return made
}

/** A function takes a limited number of arguments. */
const MOST_VALUES = 5000
const NO_RAW: readonly string[] = Object.freeze([])

/**
 * The text of a statement in one pass. The server copies the parts of each fragment into the fragment around it, so with a
 * fragment for each level, a formula with 31 levels took more than the second that a call has with no wait. An interim
 * for G171 of FERROBASE-GAPS.md.
 */
class FlatText {
    readonly #read: ServerRead
    readonly #written: Fragment[] = []
    #texts = ['']
    #values: (Value | Fragment)[] = []

    constructor(read: ServerRead) {
        this.#read = read
    }

    /** The space between two texts is the one that the server puts there: `-` and `-` together would be a comment. */
    text(text: string) {
        if (text === '') return
        const last = this.#texts.length - 1
        this.#texts[last] = this.#texts[last] ? `${this.#texts[last]} ${text}` : text
    }

    value(value: Value | Fragment) {
        this.#values.push(value)
        this.#texts.push('')
        if (this.#values.length === MOST_VALUES) this.#write()
    }

    /**
     * This is the one place with a call of `read.sql` that is no template: each text comes from a tag of `sql/fragment`,
     * which takes only a template, or is a separator of its list.
     */
    #write() {
        const strings = Object.freeze(Object.assign(this.#texts, { raw: NO_RAW }))
        this.#written.push(this.#read.sql(strings, ...this.#values))
        this.#texts = ['']
        this.#values = []
    }

    fragment(): Fragment {
        this.#write()
        return this.#read.join(this.#written, '')
    }
}

interface Writer {
    readonly read: ServerRead
    readonly filtersOf: FiltersOf
    readonly names: Map<string, Fragment>
    readonly flat: FlatText
}

// Not a local function of `fragmentOf`: one that calls itself is a cycle, which stays in the memory of the call
function write(writer: Writer, shape: Shape) {
    const { read, filtersOf, names, flat } = writer
    switch (shape.type) {
        case 'table':
            return flat.value(tableOf(read, filtersOf, shape))
        case 'field':
            return flat.value(
                read.field(
                    shape.collection as Parameters<ServerRead['field']>[0],
                    shape.field as Parameters<ServerRead['field']>[1]
                )
            )
        case 'alias':
            return flat.value(nameOf(read, names, shape.name))
        case 'list':
            for (const [i, item] of shape.items.entries()) {
                if (i > 0) flat.text(shape.separator)
                write(writer, item.shape)
            }
            return
        case 'text':
            for (const [i, text] of shape.strings.entries()) {
                flat.text(text)
                const part = shape.parts[i]
                if (part === undefined) continue
                if (isFragment(part)) write(writer, part.shape)
                else flat.value(part)
            }
    }
}

/** The fragment of the server for a statement of the engine. */
function fragmentOf(read: ServerRead, filtersOf: FiltersOf, statement: Statement): Fragment {
    const flat = new FlatText(read)
    write({ read, filtersOf, names: new Map(), flat }, statement.shape)
    return flat.fragment()
}

/** The read of the engine on an open `db.read`, with the rights of its user. */
export function serverRead(read: ServerRead): Read {
    const priors = new Priors()
    /** Reads first what the filters of the statement need. */
    async function fragmentFor(statement: Statement, { timeoutMs, signal }: ReadOptions) {
        priors.trim()
        await priors.load(statement, prior =>
            read.all(fragmentOf(read, priors.reader(), prior), { timeoutMs, signal })
        )
        return fragmentOf(read, priors.reader(), statement)
    }
    return {
        async all<R>(statement: Statement, options: ReadOptions) {
            try {
                return await read.all<R>(await fragmentFor(statement, options), options)
            } catch (error) {
                throw failureOf(error, options.signal)
            }
        },
        async *stream<R>(statement: Statement, options: StreamOptions) {
            try {
                yield* read.stream<R>(await fragmentFor(statement, options), options)
            } catch (error) {
                throw failureOf(error, options.signal)
            }
        },
        collections: () => read.collections(),
    }
}
