import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import type { TableColumn } from './definition'
import { changedCells } from './merge-rows'
import type { TableRow } from './values'

/**
 * How a host keeps a table built-in's rows (`storage: 'rows'`) in its own
 * collection. Core never writes those rows. The host reads its records into
 * table rows with their positions (`storedRowsOf`), hands them to `useFormEdit`, and writes the
 * plan `patch()` returns (or `planTableWrites([], rows, columns)` on create): a
 * new row with `toRecord`, an update with `updatedFieldsOf`. A plan numbers the rows 0, 1, 2. Two people who save at
 * the same moment can leave a gap, or one position two times. The next plan for the table compares with the stored
 * positions, and puts them right.
 */
export interface TableRowMapper<R extends { id: string }, W = Partial<R>> {
    /** The row's cells, keyed by column key. The id always comes from the record. */
    toRow: (record: R) => Record<string, unknown>
    /** The record's sort key. */
    positionOf: (record: R) => number
    /** The fields to write for a row at a position. Never the id. */
    toRecord: (row: TableRow, position: number) => W
}

/** The reading part of a mapper. For a checklist, `toRow` gives `text` and `done`. */
export type RowReader<R extends { id: string }, T extends object> = {
    toRow: (record: R) => T
    positionOf: (record: R) => number
}

/** The rows in the order of their positions. Rows with one position are in the order of their ids, on each client. */
export function tableRowsOf<R extends { id: string }, T extends object>(
    records: readonly R[],
    mapper: RowReader<R, T>
): (T & { id: string })[] {
    return [...records]
        .sort((x, y) => mapper.positionOf(x) - mapper.positionOf(y) || (x.id < y.id ? -1 : 1))
        .map(record => ({ ...mapper.toRow(record), id: record.id }))
}

/** The rows of a table or of a checklist with `storage: 'rows'`, as the store has them. */
export interface StoredRows<T extends { id: string } = TableRow> {
    rows: T[]
    /** The stored position of each row, by its id. */
    positions: Readonly<Record<string, number>>
}

/** The rows with their stored positions, for `useFormEdit`. */
export function storedRowsOf<R extends { id: string }, T extends object>(
    records: readonly R[],
    mapper: RowReader<R, T>
): StoredRows<T & { id: string }> {
    return {
        rows: tableRowsOf(records, mapper),
        positions: Object.fromEntries(records.map(r => [r.id, mapper.positionOf(r)])),
    }
}

export interface TableRowWrite {
    row: TableRow
    position: number
}

/** A change of a stored row. Another person can write the other cells at the same time, so they are not in it. */
export interface TableRowUpdate {
    id: string
    /** The cells that changed, and the computed cells that follow from them. Empty for a row that only moved. */
    cells: Record<string, unknown>
    /** The new position. Absent when the row stays at its position. */
    position?: number
    /** The row before the change, for `updatedFieldsOf`. */
    before: TableRowWrite
}

export interface TableWritePlan {
    insert: TableRowWrite[]
    update: TableRowUpdate[]
    remove: string[]
}

const NO_CELLS: ReadonlySet<string> = new Set()

/** No row has it, so each place of the row is another one. */
const UNKNOWN_POSITION = -1

/** The keys of the computed columns, which the engine fills. */
export function computedCellsOf(columns: readonly TableColumn[] | undefined): ReadonlySet<string> {
    if (!columns) return NO_CELLS
    return new Set(columns.filter(c => c.kind === 'computed').map(c => c.key))
}

/**
 * What the host writes so its rows match `after`; a row's position is its index
 * there. Computed `columns` alone never make an update: the form fills them
 * on every row, and a stored row may not hold them, so comparing them would
 * rewrite every row. An updated row still carries its changed computed cells. `columns`
 * is required: a host that left it out would rewrite rows with stale computed cells.
 *
 * `positions` has each position that a row of `before` can have in the store: more than one while a save is on its
 * way. The plan writes the position of a row when one of them is not its index in `after`, and also when a row is not in
 * `positions`: then nobody knows where it is.
 */
export function planTableWrites(
    before: readonly TableRow[],
    after: readonly TableRow[],
    columns: readonly TableColumn[],
    positions: ReadonlyMap<string, readonly number[]> = new Map()
): TableWritePlan {
    const computed = computedCellsOf(columns)
    const stored = new Map(before.map(row => [row.id, row] as const))
    const plan: TableWritePlan = { insert: [], update: [], remove: [] }
    after.forEach((row, position) => {
        const old = stored.get(row.id)
        if (!old) {
            plan.insert.push({ row, position })
            return
        }
        const hasEdit = Object.keys(changedCells(old, row, computed)).length > 0
        const from = (positions.get(row.id) ?? [UNKNOWN_POSITION]).find(p => p !== position)
        const isMoved = from !== undefined
        if (!hasEdit && !isMoved) return
        const cells = hasEdit ? changedCells(old, row, NO_CELLS) : {}
        plan.update.push({
            id: row.id,
            cells,
            ...(isMoved ? { position } : {}),
            before: { row: old, position: from ?? position },
        })
    })
    const kept = new Set(after.map(row => row.id))
    plan.remove = before.filter(row => !kept.has(row.id)).map(row => row.id)
    return plan
}

/**
 * The fields of the record that an update changes. Write only these: `toRecord` of the whole row would set back a cell
 * that another person changed.
 */
export function updatedFieldsOf<R extends { id: string }, W extends object>(
    mapper: TableRowMapper<R, W>,
    { cells, position, before }: TableRowUpdate
): Partial<W> {
    const old = mapper.toRecord(before.row, before.position)
    const next = mapper.toRecord({ ...before.row, ...cells }, position ?? before.position)
    const out: Partial<W> = { ...next }
    for (const field in next) if (sameValue(old[field], next[field])) delete out[field]
    return out
}

/**
 * A blank row: null in every editable column. Computed cells are the engine's.
 * A table with row kinds passes the row's `kind`, kept in its `kind` cell.
 */
export function newTableRow(columns: readonly TableColumn[], id: string, kind?: string): TableRow {
    const row: TableRow = { id }
    if (kind !== undefined) row.kind = kind
    for (const c of columns) if (c.kind !== 'computed') row[c.key] = null
    return row
}

/** `rows` with `row` at `index` (0 first; `rows.length` appends). */
export function insertRow(rows: readonly TableRow[], index: number, row: TableRow): TableRow[] {
    const next = [...rows]
    next.splice(Math.max(0, Math.min(index, rows.length)), 0, row)
    return next
}

/** `rows` with a copy of the row `id` (same cells and kind, id `newId`) right below it. */
export function duplicateRow(rows: readonly TableRow[], id: string, newId: string): TableRow[] {
    const index = rows.findIndex(r => r.id === id)
    if (index < 0) return [...rows]
    return insertRow(rows, index + 1, { ...rows[index], id: newId })
}

/** `rows` with the row `id` replaced, at its place, by `replacement` (a bundle expanded into lines). */
export function replaceRows(
    rows: readonly TableRow[],
    id: string,
    replacement: readonly TableRow[]
): TableRow[] {
    const index = rows.findIndex(r => r.id === id)
    if (index < 0) return [...rows]
    return [...rows.slice(0, index), ...replacement, ...rows.slice(index + 1)]
}

/**
 * Every row with a value, maybe null, in every editable column, and a cleared
 * number (`''` from the number input) as null. A cell must never be absent:
 * react-hook-form fills an absent value from the default at the same index, so
 * a moved row would take its neighbour's value.
 */
export function completeTableRows(
    columns: readonly TableColumn[],
    rows: readonly TableRow[]
): TableRow[] {
    return rows.map(row => {
        const out: TableRow = { ...row }
        for (const c of columns) {
            if (c.kind === 'computed') continue
            const value = out[c.key]
            if (value === undefined || (c.kind === 'number' && value === '')) out[c.key] = null
        }
        return out
    })
}

export function moveRow(rows: TableRow[], id: string, delta: -1 | 1): TableRow[] {
    const from = rows.findIndex(r => r.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= rows.length) return rows
    const next = [...rows]
    const [row] = next.splice(from, 1)
    next.splice(to, 0, row)
    return next
}
