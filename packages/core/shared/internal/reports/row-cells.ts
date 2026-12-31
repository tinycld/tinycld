import type { ResultRow } from './types'

// Which cells of a row a report shows: a figure shows one time. The screen (rows.ts) and the file of an export
// (export/sheet.ts of the server) have the same rule; group-row-cells.json holds its cases.

/** What the rule reads of the definition of a report. */
export type SubtotalSpec = {
    groups?: readonly { subtotals?: boolean }[] | null
    layout?: readonly unknown[] | null
}

// Whether the engine ends this group row with its own subtotal row: an open group of a level with subtotals; in a
// layout report every group of such a level, open or closed, and every layout section (level 1). A paged run may send
// that subtotal row on a later page.
export function endsInSubtotal(row: ResultRow, spec: SubtotalSpec): boolean {
    const isLayout = (spec.layout?.length ?? 0) > 0
    // With a skipped level (groups[].blank) a row's depth does not give its level.
    const level = row.level ?? row.depth + 1
    const hasSubtotals = (isLayout && level === 1) || spec.groups?.[level - 1]?.subtotals === true
    return hasSubtotals && (row.expanded === true || isLayout)
}

/**
 * True when the row shows the cell `key`. A group row that ends in a subtotal row shows only the cells of the
 * group-only columns (`<id>` and `<id>@…`); a detail row does not repeat the cell that its label shows.
 */
export function showsCell(
    row: ResultRow,
    key: string,
    spec: SubtotalSpec,
    groupOnly: readonly string[]
): boolean {
    if (row.kind === 'detail') return key !== row.labelColumn
    if (row.kind !== 'group' || !endsInSubtotal(row, spec)) return true
    return isGroupOnlyKey(key, groupOnly)
}

/** True for a cell of a group-only column: `<id>` and `<id>@…`. */
export const isGroupOnlyKey = (key: string, groupOnly: readonly string[]) =>
    groupOnly.some(id => key === id || key.startsWith(`${id}@`))

/** A result with no detail row and no group row is empty: totals alone do not count. */
export const hasRows = (rows: readonly ResultRow[]) =>
    rows.some(row => row.kind === 'detail' || row.kind === 'group')

/** For the rows of one result in order: true for a computed row inside a section that is folded. */
export function foldedSections(): (row: ResultRow) => boolean {
    const folded = new Set<string>()
    return row => {
        if (row.kind === 'group' && row.expanded !== true) folded.add(row.id)
        return row.kind === 'computed' && row.section !== undefined && folded.has(row.section)
    }
}
