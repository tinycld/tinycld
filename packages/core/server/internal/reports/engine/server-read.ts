import type { Fragment, Read as ServerRead } from 'ferrobase:server'
import { failureOf } from '@tinycld/core/server/internal/reports/engine/failure'
import type {
    Read,
    ReadOptions,
    StreamOptions,
} from '@tinycld/core/server/internal/reports/engine/read'
import {
    isFragment,
    type Shape,
    type Statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

/**
 * The fragment of the server for a part of the engine. This is the one place with a call of `read.sql` that is no template:
 * the text comes from a tag of `sql/fragment`, which takes only a template.
 */
function fragmentOf(read: ServerRead, shape: Shape): Fragment {
    switch (shape.type) {
        case 'table':
            return read.table(shape.collection as Parameters<ServerRead['table']>[0])
        case 'field':
            return read.field(
                shape.collection as Parameters<ServerRead['field']>[0],
                shape.field as Parameters<ServerRead['field']>[1]
            )
        case 'alias':
            return read.alias(shape.name)
        case 'list':
            return read.join(
                shape.items.map(item => fragmentOf(read, item.shape)),
                shape.separator
            )
        case 'text':
            return read.sql(
                shape.strings,
                ...shape.parts.map(part => (isFragment(part) ? fragmentOf(read, part.shape) : part))
            )
    }
}

/** The read of the engine on an open `db.read`, with the rights of its user. */
export function serverRead(read: ServerRead): Read {
    const fragment = ({ shape }: Statement) => fragmentOf(read, shape)
    return {
        async all<R>(statement: Statement, options: ReadOptions) {
            try {
                return await read.all<R>(fragment(statement), options)
            } catch (error) {
                throw failureOf(error, options.signal)
            }
        },
        async *stream<R>(statement: Statement, options: StreamOptions) {
            try {
                yield* read.stream<R>(fragment(statement), options)
            } catch (error) {
                throw failureOf(error, options.signal)
            }
        },
        collections: () => read.collections(),
    }
}
