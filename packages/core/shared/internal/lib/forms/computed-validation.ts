import { type ComputeExpr, exprRefs, orderNodes } from './expression'
import { listNames } from './messages'

/** What validation needs to know about a table column. */
export interface ComputeColumn {
    key: string
    kind: string
    expression?: ComputeExpr
}

/** What validation needs to know about a field. A 'builtin' kind means "unknown here, the host check resolves it". */
export interface ComputeField {
    key: string
    kind: string
    expression?: ComputeExpr
    columns?: ComputeColumn[]
}

export interface ComputeIssue {
    path: (string | number)[]
    message: string
    hint?: string
}

const NUMERIC_KINDS = new Set(['number', 'computed', 'toggle'])
const SUMMABLE_COLUMN_KINDS = new Set(['number', 'computed'])

function columnIssues(field: ComputeField, path: (string | number)[]): ComputeIssue[] {
    const issues: ComputeIssue[] = []
    const columns = field.columns ?? []
    const kinds = new Map<string, string>()
    columns.forEach((c, i) => {
        const at = [...path, 'columns', i, 'key']
        if (c.key === 'id') issues.push({ path: at, message: 'id is reserved for the row id' })
        else if (kinds.has(c.key))
            issues.push({ path: at, message: `duplicate column key ${c.key}` })
        kinds.set(c.key, c.kind)
    })
    const hint = `Columns: ${listNames([...kinds.keys()])}`
    const deps = new Map<string, string[]>()
    columns.forEach((c, i) => {
        if (c.kind !== 'computed' || c.expression === undefined) return
        const at = [...path, 'columns', i, 'expression']
        const refs = exprRefs(c.expression)
        if (refs.aggregates.length > 0)
            issues.push({ path: at, message: 'a column formula cannot sum or count a table' })
        for (const v of refs.vars) {
            const kind = kinds.get(v)
            if (kind === undefined) issues.push({ path: at, message: `unknown column ${v}`, hint })
            else if (!NUMERIC_KINDS.has(kind))
                issues.push({
                    path: at,
                    message: `${v} is a ${kind} column and cannot be used in a formula`,
                })
        }
        deps.set(c.key, refs.vars)
    })
    const ordered = orderNodes(deps)
    if ('cycle' in ordered) {
        const index = columns.findIndex(c => c.key === ordered.cycle[0])
        issues.push({
            path: [...path, 'columns', index, 'expression'],
            message: cycleMessage(ordered.cycle),
        })
    }
    return issues
}

function cycleMessage(cycle: string[]): string {
    const path = cycle.length > 20 ? [...cycle.slice(0, 20), '…'] : cycle
    return `formula cycle: ${path.join(' → ')}`
}

/**
 * Cross-field checks for formulas: every referenced field exists and is
 * numeric, aggregates point at a table's numeric column, columns reference
 * only siblings, and nothing depends on itself. `base` is the path to the field list.
 */
export function computedIssues(fields: ComputeField[], base: (string | number)[]): ComputeIssue[] {
    const issues: ComputeIssue[] = []
    const byKey = new Map(fields.map(f => [f.key, f]))
    const hint = `Fields: ${listNames([...byKey.keys()].filter(Boolean).sort())}`
    // Built one time for each table, however many formulas read it
    const columnHints = new Map<ComputeField, string>()
    const columnHint = (table: ComputeField) => {
        const known =
            columnHints.get(table) ?? `Columns: ${listNames((table.columns ?? []).map(c => c.key))}`
        columnHints.set(table, known)
        return known
    }
    const deps = new Map<string, string[]>()
    fields.forEach((f, i) => {
        if (f.kind === 'table')
            for (const issue of columnIssues(f, [...base, i])) issues.push(issue)
        if (f.kind !== 'computed' || f.expression === undefined) return
        const at = [...base, i, 'expression']
        const refs = exprRefs(f.expression)
        for (const v of refs.vars) {
            const target = byKey.get(v)
            if (!target) issues.push({ path: at, message: `unknown field ${v}`, hint })
            else if (target.kind !== 'builtin' && !NUMERIC_KINDS.has(target.kind))
                issues.push({
                    path: at,
                    message: `${v} is a ${target.kind} field and cannot be used in a formula`,
                })
        }
        for (const a of refs.aggregates) {
            const target = byKey.get(a.table)
            if (!target) {
                issues.push({ path: at, message: `unknown field ${a.table}`, hint })
                continue
            }
            if (target.kind !== 'builtin' && target.kind !== 'table') {
                issues.push({ path: at, message: `${a.table} is not a table` })
                continue
            }
            if (a.column === undefined || !target.columns) continue
            const column = target.columns.find(c => c.key === a.column)
            if (!column)
                issues.push({
                    path: at,
                    message: `unknown column ${a.column}`,
                    hint: columnHint(target),
                })
            else if (!SUMMABLE_COLUMN_KINDS.has(column.kind))
                issues.push({ path: at, message: `column ${a.column} is not numeric` })
        }
        deps.set(f.key, refs.vars)
    })
    const ordered = orderNodes(deps)
    if ('cycle' in ordered) {
        const index = fields.findIndex(f => f.key === ordered.cycle[0])
        issues.push({
            path: [...base, index, 'expression'],
            message: cycleMessage(ordered.cycle),
        })
    }
    return issues
}
