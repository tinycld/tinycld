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

/**
 * The fragment of the server for a part of the engine. This is the one place with a call of `read.sql` that is no template:
 * the text comes from a tag of `sql/fragment`, which takes only a template.
 */
function fragmentOf(
    read: ServerRead,
    filtersOf: FiltersOf,
    shape: Shape,
    names = new Map<string, Fragment>()
): Fragment {
    switch (shape.type) {
        case 'table':
            return tableOf(read, filtersOf, shape)
        case 'field':
            return read.field(
                shape.collection as Parameters<ServerRead['field']>[0],
                shape.field as Parameters<ServerRead['field']>[1]
            )
        case 'alias':
            return nameOf(read, names, shape.name)
        case 'list':
            return read.join(
                shape.items.map(item => fragmentOf(read, filtersOf, item.shape, names)),
                shape.separator
            )
        case 'text':
            return read.sql(
                shape.strings,
                ...shape.parts.map(part =>
                    isFragment(part) ? fragmentOf(read, filtersOf, part.shape, names) : part
                )
            )
    }
}

/** The read of the engine on an open `db.read`, with the rights of its user. */
export function serverRead(read: ServerRead): Read {
    const priors = new Priors()
    /** Reads first what the filters of the statement need. */
    async function fragmentFor(statement: Statement, { timeoutMs, signal }: ReadOptions) {
        await priors.load(statement, prior =>
            read.all(fragmentOf(read, priors.reader(), prior.shape), { timeoutMs, signal })
        )
        return fragmentOf(read, priors.reader(), statement.shape)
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
