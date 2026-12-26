import type { Fragment, Read as ServerRead } from 'ferrobase:server'
import { failureOf } from '@tinycld/core/server/internal/reports/engine/failure'
import type {
    Read,
    ReadOptions,
    StreamOptions,
} from '@tinycld/core/server/internal/reports/engine/read'
import {
    MOST_IN_LIST,
    usefulFilters,
} from '@tinycld/core/server/internal/reports/engine/sql/filters'
import {
    type FieldFilter,
    isFragment,
    type Shape,
    type Statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { Priors } from '@tinycld/core/server/internal/reports/engine/sql/priors'

/** The `where` of `read.table`, or nothing when there is no filter. */
function whereOf(filters: readonly FieldFilter[]): object | undefined {
    const tests = usefulFilters(filters).flatMap(({ field, values, start, end }) => {
        const lists: object[] = []
        for (let from = 0; values && (from === 0 || from < values.length); from += MOST_IN_LIST) {
            lists.push({ [field]: { _in: values.slice(from, from + MOST_IN_LIST) } })
        }
        const [list] = lists
        const range = {
            ...(start !== undefined && { _gte: start }),
            ...(end !== undefined && { _lt: end }),
        }
        return [
            ...(list ? [lists.length > 1 ? { _or: lists } : list] : []),
            ...(Object.keys(range).length > 0 ? [{ [field]: range }] : []),
        ]
    })
    return tests.length > 0 ? { _and: tests } : undefined
}

/**
 * The fragment of the server for a part of the engine. This is the one place with a call of `read.sql` that is no template:
 * the text comes from a tag of `sql/fragment`, which takes only a template.
 */
function fragmentOf(read: ServerRead, priors: Priors, shape: Shape): Fragment {
    switch (shape.type) {
        case 'table':
            return read.table(
                shape.collection as Parameters<ServerRead['table']>[0],
                whereOf(priors.filtersOf(shape)) as Parameters<ServerRead['table']>[1]
            )
        case 'field':
            return read.field(
                shape.collection as Parameters<ServerRead['field']>[0],
                shape.field as Parameters<ServerRead['field']>[1]
            )
        case 'alias':
            return read.alias(shape.name)
        case 'list':
            return read.join(
                shape.items.map(item => fragmentOf(read, priors, item.shape)),
                shape.separator
            )
        case 'text':
            return read.sql(
                shape.strings,
                ...shape.parts.map(part =>
                    isFragment(part) ? fragmentOf(read, priors, part.shape) : part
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
            read.all(fragmentOf(read, priors, prior.shape), { timeoutMs, signal })
        )
        return fragmentOf(read, priors, statement.shape)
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
