import type { FerrobaseRow } from '@ferrobase/client'
import type { TableRowMapper } from '@tinycld/core/shared/lib/forms/table-rows'
import type schema from '../schema'

export type Order = FerrobaseRow<typeof schema.orders>
type Line = FerrobaseRow<typeof schema.order_lines>
type LineFields = Pick<Line, 'kind' | 'note' | 'item' | 'qty' | 'rate' | 'who' | 'position'>

// The amount is not here: the server computes it
export const lineMapper: TableRowMapper<Line, LineFields> = {
    toRow: line => ({
        kind: line.kind,
        note: line.note,
        item: line.item,
        qty: line.qty,
        rate: line.rate,
        who: line.who,
    }),
    positionOf: line => line.position,
    toRecord: (row, position) => ({
        kind: typeof row.kind === 'string' ? row.kind : 'line',
        note: typeof row.note === 'string' ? row.note : null,
        item: typeof row.item === 'string' ? row.item : null,
        qty: typeof row.qty === 'number' ? row.qty : null,
        rate: typeof row.rate === 'number' ? row.rate : null,
        who: typeof row.who === 'string' && row.who !== '' ? row.who : null,
        position,
    }),
}
