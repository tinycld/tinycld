import type { FerrobaseRow } from '@ferrobase/client'
import type { TableRowMapper } from '@tinycld/core/shared/lib/forms/table-rows'
import type schema from '../schema'

export type Order = FerrobaseRow<typeof schema.orders>
type Line = FerrobaseRow<typeof schema.order_lines>
type LineFields = Pick<Line, 'item' | 'qty' | 'rate' | 'position'>

// The amount is not here: the server computes it
export const lineMapper: TableRowMapper<Line, LineFields> = {
    toRow: line => ({ item: line.item, qty: line.qty, rate: line.rate }),
    positionOf: line => line.position,
    toRecord: (row, position) => ({
        item: typeof row.item === 'string' ? row.item : null,
        qty: typeof row.qty === 'number' ? row.qty : null,
        rate: typeof row.rate === 'number' ? row.rate : null,
        position,
    }),
}
