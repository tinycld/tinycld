import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import type { TableRow } from './values'

type Rows = readonly TableRow[]
type Cells = ReadonlySet<string>

export interface RowMergeInput {
    /** The live rows of the last merge. A cell of `draft` that differs from it is a change of the user. */
    base: Rows
    /**
     * The rows as they were when the user changed them. It differs from `base` only where another person changed the
     * same cell, or a row that the user changed or removed.
     */
    origin: Rows
    /** The rows in the form. */
    draft: Rows
    /** The rows that the server has now. */
    live: Rows
    /** The computed cells. The engine fills them, so they are never a change of a person. */
    computed: Cells
    /** The rows that a save on its way inserts. The live rows can lack them, and that is no removal of a person. */
    adding?: ReadonlySet<string>
}

export interface RowMerge {
    /** The new rows of the form. `live` is the next `base`. */
    rows: TableRow[]
    /** The next `origin`. */
    origin: TableRow[]
}

const byId = (rows: Rows) => new Map(rows.map(row => [row.id, row] as const))

/** The cells that differ, with the value that `to` has. The id and the cells of `ignored` do not count. */
export function changedCells(from: TableRow, to: TableRow, ignored: Cells) {
    const out: Record<string, unknown> = {}
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
        if (key === 'id' || ignored.has(key) || sameValue(from[key], to[key])) continue
        out[key] = to[key]
    }
    return out
}

const isSameRow = (a: TableRow, b: TableRow, ignored: Cells) =>
    Object.keys(changedCells(a, b, ignored)).length === 0

function mergeCells(
    base: TableRow,
    origin: TableRow,
    draft: TableRow,
    live: TableRow,
    computed: Cells
) {
    const mine = changedCells(base, draft, computed)
    const row: TableRow = { ...live }
    const nextOrigin: TableRow = { ...live }
    for (const [key, value] of Object.entries(mine)) {
        if (sameValue(value, live[key])) continue
        row[key] = value
        nextOrigin[key] = origin[key]
    }
    return { row, origin: nextOrigin }
}

/** Puts each id of `ids` that `order` does not have after the id before it in `ids`. */
function placeAfterNeighbour(order: string[], ids: readonly string[]): string[] {
    const out = [...order]
    const placed = new Set(order)
    let at = 0
    for (const id of ids) {
        if (placed.has(id)) {
            at = out.indexOf(id) + 1
            continue
        }
        out.splice(at, 0, id)
        placed.add(id)
        at += 1
    }
    return out
}

/** The order of the live rows, or the order of the user when the user moved a row. */
function mergeOrder({ base, draft, live }: RowMergeInput, kept: ReadonlyMap<string, TableRow>) {
    const [inBase, inDraft, inLive] = [byId(base), byId(draft), byId(live)]
    const shared = (rows: Rows) =>
        rows.map(row => row.id).filter(id => inBase.has(id) && inDraft.has(id) && inLive.has(id))
    const isMovedByUser = !sameValue(shared(base), shared(draft))
    const [first, second] = isMovedByUser ? [draft, live] : [live, draft]
    const keptIds = (rows: Rows) => rows.map(row => row.id).filter(id => kept.has(id))
    return placeAfterNeighbour(keptIds(first), keptIds(second))
}

/**
 * Lays the changes of the user over the rows that another person changed: by the id of the row and by cell, never by
 * index. When both changed a cell, or one removed a row that the other changed, the user wins, and `origin` keeps what
 * tells it to the user. A second merge with the same live rows changes nothing.
 */
export function mergeRows(input: RowMergeInput): RowMerge {
    const { computed } = input
    const base = byId(input.base)
    const origin = byId(input.origin)
    const draft = byId(input.draft)
    const live = byId(input.live)
    const rows = new Map<string, TableRow>()
    const nextOrigin = new Map<string, TableRow>()

    for (const [id, row] of draft) {
        const theirs = live.get(id)
        const before = base.get(id) ?? origin.get(id)
        if (theirs) {
            const start = before ?? theirs
            const merged = mergeCells(start, origin.get(id) ?? start, row, theirs, computed)
            rows.set(id, merged.row)
            nextOrigin.set(id, merged.origin)
        } else if (!before) {
            rows.set(id, row)
        } else if (input.adding?.has(id) || !isSameRow(before, row, computed)) {
            // Another person removed a row with a change of the user
            rows.set(id, row)
            nextOrigin.set(id, before)
        }
    }
    for (const [id, row] of live) {
        if (draft.has(id)) continue
        const before = origin.get(id) ?? base.get(id)
        // The user removed a row that was there before. Any other row is a new one of another person.
        if (!before) rows.set(id, row)
        nextOrigin.set(id, before ?? row)
    }
    return {
        rows: mergeOrder(input, rows).flatMap(id => rows.get(id) ?? []),
        origin: [...nextOrigin.values()],
    }
}
