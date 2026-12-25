import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { changedCells } from '@tinycld/core/shared/lib/forms/merge-rows'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { sameValue } from './same-value'

/** One change that a save sent. Each one can be laid over the live values, or taken out of them. */
export type SentChange = { field: string } & (
    | { kind: 'value'; from: unknown; to: unknown }
    | { kind: 'cell'; row: string; cell: string; from: unknown; to: unknown }
    | { kind: 'insert' | 'remove'; row: TableRow; after: string | null }
    | { kind: 'order'; from: string[]; to: string[] }
)

const isRow = (value: unknown): value is TableRow =>
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id !== ''

/**
 * A list of rows with ids: a table, a checklist, or such a list of a host component. No value is a list with no rows.
 * Undefined for any other value, also for a list with no ids (the options of a select, files): that is one value.
 */
export function rowsOf(value: unknown): TableRow[] | undefined {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value) || !value.every(isRow)) return undefined
    return new Set(value.map(row => row.id)).size === value.length ? value : undefined
}

const idsOf = (rows: readonly TableRow[]) => rows.map(row => row.id)

/** The ids of `rows` that are in `ids`, in the order of `rows`. */
function only(rows: readonly TableRow[], ids: readonly string[]): string[] {
    const wanted = new Set(ids)
    return idsOf(rows).filter(id => wanted.has(id))
}

/** The ids of `ids` that `rows` has, in the order of `ids`. */
function idsIn(rows: readonly TableRow[], ids: readonly string[]): string[] {
    const present = new Set(idsOf(rows))
    return ids.filter(id => present.has(id))
}

function rowChanges(
    field: string,
    from: TableRow[],
    to: TableRow[],
    computed: ReadonlySet<string>
) {
    const out: SentChange[] = []
    const before = new Map(from.map(row => [row.id, row] as const))
    const after = new Map(to.map(row => [row.id, row] as const))
    from.forEach((row, i) => {
        if (after.has(row.id)) return
        out.push({ field, kind: 'remove', row, after: from[i - 1]?.id ?? null })
    })
    const order = { from: only(from, idsOf(to)), to: only(to, idsOf(from)) }
    if (!sameValue(order.from, order.to)) out.push({ field, kind: 'order', ...order })
    to.forEach((row, i) => {
        if (before.has(row.id)) return
        out.push({ field, kind: 'insert', row, after: to[i - 1]?.id ?? null })
    })
    for (const row of to) {
        const old = before.get(row.id)
        if (!old) continue
        for (const [cell, value] of Object.entries(changedCells(old, row, computed)))
            out.push({ field, kind: 'cell', row: row.id, cell, from: old[cell], to: value })
    }
    return out
}

// A new row goes after its neighbour, so the rows that stay must have their order first
const RANK = { remove: 0, order: 1, insert: 2, cell: 3, value: 3 }

/** The changes in the order in which they give the right rows. */
export const inOrder = (changes: readonly SentChange[]): SentChange[] =>
    [...changes].sort((a, b) => RANK[a.kind] - RANK[b.kind])

/** What changed in one field, in the order of `inOrder`. */
export function changesOf(
    field: string,
    from: unknown,
    to: unknown,
    computed: ReadonlySet<string>
): SentChange[] {
    if (sameValue(from, to)) return []
    const [before, after] = [rowsOf(from), rowsOf(to)]
    if (before && after && before.length + after.length > 0)
        return rowChanges(field, before, after, computed)
    return [{ field, kind: 'value', from, to }]
}

/** The change that takes `change` back. */
export function inverseOf(change: SentChange): SentChange {
    switch (change.kind) {
        case 'insert':
            return { ...change, kind: 'remove' }
        case 'remove':
            return { ...change, kind: 'insert' }
        case 'order':
            return { ...change, from: change.to, to: change.from }
        default:
            return { ...change, from: change.to, to: change.from }
    }
}

/** The rows of `ids` in the order of `ids`, in the places that they had together. The other rows stay. */
function reorder(rows: readonly TableRow[], ids: readonly string[]): TableRow[] {
    const byId = new Map(rows.map(row => [row.id, row] as const))
    const wanted = new Set(ids)
    const queue = ids.flatMap(id => byId.get(id) ?? [])
    return rows.map(row => (wanted.has(row.id) ? (queue.shift() ?? row) : row))
}

/** `value` with the change in it. */
export function withChange(change: SentChange, value: unknown): unknown {
    if (change.kind === 'value') return change.to
    const rows = rowsOf(value)
    if (!rows) return value
    switch (change.kind) {
        case 'cell':
            return rows.map(row =>
                row.id === change.row ? { ...row, [change.cell]: change.to } : row
            )
        case 'remove':
            return rows.filter(row => row.id !== change.row.id)
        case 'insert': {
            if (rows.some(row => row.id === change.row.id))
                return rows.map(row => (row.id === change.row.id ? change.row : row))
            const at = rows.findIndex(row => row.id === change.after) + 1
            return [...rows.slice(0, at), change.row, ...rows.slice(at)]
        }
        case 'order':
            return reorder(rows, change.to)
    }
}

/** True when `value` shows the result of the change. */
export function showsChange(change: SentChange, value: unknown): boolean {
    if (change.kind === 'value') return sameValue(value, change.to)
    const rows = rowsOf(value)
    if (!rows) return false
    switch (change.kind) {
        case 'cell': {
            const row = rows.find(r => r.id === change.row)
            return row !== undefined && sameValue(row[change.cell], change.to)
        }
        case 'insert':
            return rows.some(row => row.id === change.row.id)
        case 'remove':
            return !rows.some(row => row.id === change.row.id)
        case 'order':
            return sameValue(only(rows, change.to), idsIn(rows, change.to))
    }
}

/** The same change from another value. */
export function startingFrom(change: SentChange, from: unknown): SentChange {
    if (change.kind === 'value' || change.kind === 'cell') return { ...change, from }
    return change
}

/** The name of the row of a change. A change of no single row gives a name that no row has. */
export function rowKeyOf(change: SentChange): string {
    if (change.kind === 'cell') return JSON.stringify([change.field, change.row])
    if (change.kind === 'insert' || change.kind === 'remove')
        return JSON.stringify([change.field, change.row.id])
    return change.field
}

/** The name of what a change is about, so that a later save of the same thing takes its place. */
export function targetOf(change: SentChange): string {
    if (change.kind === 'cell') return JSON.stringify([change.field, change.row, change.cell])
    if (change.kind === 'insert' || change.kind === 'remove') return rowKeyOf(change)
    return JSON.stringify([change.field, change.kind])
}

export function withChanges(changes: readonly SentChange[], values: FormValues): FormValues {
    const out = { ...values }
    for (const change of changes) out[change.field] = withChange(change, out[change.field])
    return out
}
