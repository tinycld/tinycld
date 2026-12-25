import { textBound } from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import type { GroupKey } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import {
    currencyName,
    isSame,
    keyName,
    keysOf,
    levelNames,
} from '@tinycld/core/server/internal/reports/engine/compile/keys'
import type { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { ROW_ID, Select } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    labelKey,
    labelOf,
    optionLabel,
} from '@tinycld/core/server/internal/reports/engine/compile/shown'
import type { Code, SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    type KeyValue,
    orderOf,
    readCursor,
    rowsAfter,
    type SortKey,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import {
    alias,
    type Expression,
    type Statement,
    type Step,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { naturalText } from '@tinycld/core/server/internal/reports/engine/sql/text'
import type { ColumnPlan, ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import { isNumeric } from '@tinycld/core/shared/internal/reports/definition/values'
import type { SelectOption } from '@tinycld/core/shared/internal/reports/types'

// The statement of the detail rows: a page of all rows, or the rows of the open groups of a page.

/** What a cell holds, and the names of its parts in the rows of a statement. */
export interface CellPlan {
    readonly plan: ColumnPlan
    readonly type: ResultType
    readonly options?: readonly SelectOption[]
    readonly value: string
    readonly code?: Code
    readonly codeName?: string
    readonly label?: LabelPlan
    readonly tone?: string
}

export interface LabelPlan {
    readonly type: ResultType
    readonly options?: readonly SelectOption[]
    readonly value: string
    readonly code?: Code
    readonly codeName?: string
    /** The name of the id, for the label of a record. */
    readonly id?: string
}

/** A sort key of the reader. */
export interface ViewSort {
    readonly column: ColumnPlan
    /** The first column of a report whose detail rows have a label sorts by the label. */
    readonly label?: SpecNode
    readonly isDescending: boolean
}

/** The rows of these open groups, in the order of the groups. */
export interface LeafRows {
    readonly leaves: readonly GroupKey[]
    /** The sort values of the last row that a page before had, by the place of its group in `leaves`. */
    readonly after: ReadonlyMap<number, readonly KeyValue[]>
}

export interface PageInput {
    readonly viewSort: readonly ViewSort[]
    readonly limit: number
    /** Which rows. Without it, all of them from the start. */
    readonly rows?: { readonly cursor: string } | LeafRows | { readonly ids: readonly string[] }
}

export interface PagePlan {
    readonly statement: Statement
    readonly keys: readonly SortKey[]
    readonly cells: readonly CellPlan[]
    readonly label?: LabelPlan
}

const LABEL = 'lab'
export const OPEN = 'opn'
/** The name of the place of the group of a row in `leaves`. */
export const LEAF = 'leaf'

const codeOf = (select: Select, code: Code | undefined, name: string) =>
    code && 'id' in code ? select.add(name, code.fragment) : undefined

/** How a value names a row: a record by its label. */
export function labelPlanOf(select: Select, value: SqlValue, name: string): LabelPlan {
    const shown = value.target ? labelOf(value) : value
    return {
        type: shown.options ? 'text' : shown.type,
        options: shown.options,
        value: select.add(name, shown.fragment),
        code: shown.code,
        codeName: codeOf(select, shown.code, `${name}k`),
        id: value.target && select.add(`${name}id`, value.fragment),
    }
}

function cellOf(rows: ReportRows, select: Select, plan: ColumnPlan, index: number): CellPlan {
    const value = rows.cell(plan)
    const { type, options, code } = value
    return {
        plan,
        type,
        options,
        value: select.add(`d${index}`, value.fragment),
        code,
        codeName: codeOf(select, code, `k${index}`),
        label: value.target && labelPlanOf(select, value, `l${index}`),
        tone: plan.tone && select.add(`n${index}`, rows.cell(plan.tone).fragment),
    }
}

const kindOf = (type: ResultType): SortKey['kind'] => {
    if (type === '') return undefined
    return isNumeric(type) || type === 'datetime' ? 'number' : 'text'
}

/** The values that one key of a sort is: what the reader sees first, then the value itself. */
export function* sortValues(value: SqlValue, isNatural = false) {
    const shown = value.target
        ? labelKey(value)
        : value.options && {
              ...value,
              type: 'text' as const,
              fragment: optionLabel(value.fragment, value.options),
          }
    if (isNatural) {
        const text = shown ?? value
        yield { part: '@natural', fragment: naturalText(text.fragment), kind: 'text' as const }
    } else if (shown) {
        yield {
            part: value.target ? '@label' : '@shown',
            fragment: shown.fragment,
            kind: undefined,
        }
    }
    yield { part: '', fragment: value.fragment, kind: kindOf(value.type) }
}

function sortKeys(rows: ReportRows, select: Select, viewSort: readonly ViewSort[]): SortKey[] {
    const keys: SortKey[] = []
    const add = (of: string, value: SqlValue, isDescending: boolean, isNatural = false) => {
        for (const { part, fragment: key, kind } of sortValues(value, isNatural)) {
            const name = select.add(`z${keys.length}`, key)
            keys.push({ of: `${of}${part}`, name, column: sql`${alias(name)}`, isDescending, kind })
        }
    }
    for (const { column, label, isDescending } of viewSort) {
        const value = label ? rows.formula(label, 'detail.label') : rows.cell(column)
        add(`view:${column.column.id}`, value, isDescending, column.column.natural)
    }
    for (const { column, formula, at, isDescending } of rows.plan.sort) {
        if (formula) add(`=${JSON.stringify(formula)}`, rows.formula(formula, at), isDescending)
        else if (column) add(column.column.id, rows.cell(column), isDescending)
    }
    const id = { of: 'id', name: ROW_ID, column: sql`${alias(ROW_ID)}`, isDescending: false }
    return [...keys, { ...id, kind: 'text' }]
}

/** Adds the keys of the groups to each row, and reads only the rows that can be in an open one. */
function addGroupKeys(rows: ReportRows, select: Select, leaves: readonly GroupKey[]) {
    const { groups, currencies } = keysOf(rows)
    for (const [i, { fragment: key, stored }] of groups.entries()) {
        select.add(keyName(i), key)
        if (rows.plan.groups[i]?.group.bucket || leaves.length === 0) continue
        const values = new Set(leaves.map(leaf => leaf[i]))
        for (const bound of textBound(stored, [...values])) rows.rows.bound(bound)
    }
    for (const [i, { fragment: code }] of currencies.entries()) select.add(currencyName(i), code)
    return levelNames(groups.length, currencies.length)
}

/** The open groups with their places. SQLite reads the list one time. */
function leafStep(rows: ReportRows, leaves: readonly GroupKey[], names: readonly string[]): Step {
    const keys = names.map((name, i) => sql`value ->> ${i} AS ${alias(`of${name}`)}`)
    const list = JSON.stringify(leaves)
    return {
        name: rows.names.next('s'),
        select: sql`SELECT key AS ${alias(LEAF)}, ${sql.join(keys, ', ')} FROM json_each(${list})`,
    }
}

/** The rows after those that a page before had. */
function leavesAfter(keys: readonly SortKey[], { after }: LeafRows): Expression {
    const tests = [...after].map(
        ([place, values]) => sql`(${alias(LEAF)} <> ${place} OR ${rowsAfter(keys, values)})`
    )
    return tests.length > 0 ? sql.join(tests, ' AND ') : sql`1`
}

/** One page of the detail rows, and one row more when there is a next page. */
export function compilePage(rows: ReportRows, input: PageInput): PagePlan {
    const { viewSort, limit, rows: read } = input
    const { columns, spec, groups } = rows.plan
    const select = new Select()
    select.add(ROW_ID, sql`${rows.rows.id([])}`)
    const leafRows = read && 'leaves' in read ? read : undefined
    const names = groups.length > 0 ? addGroupKeys(rows, select, leafRows?.leaves ?? []) : []
    const keys = sortKeys(rows, select, viewSort)
    const cells = columns.flatMap((plan, index) =>
        plan.nest > 0 || plan.toneOf ? [] : [cellOf(rows, select, plan, index)]
    )
    const { label, open } = spec.detail ?? {}
    const labelPlan = label && labelPlanOf(select, rows.formula(label, 'detail.label'), LABEL)
    if (open) select.add(OPEN, rows.formula(open, 'detail.open').fragment)
    if (read && 'ids' in read) {
        const field = { key: 'id', label: '', type: 'relation' as const }
        for (const bound of textBound({ key: 'id', isLink: false, field }, read.ids)) {
            rows.rows.bound(bound)
        }
    }
    const { sources, steps, from, where } = rows.finish()
    let found = sql`(SELECT ${select.list} FROM ${from} WHERE ${where})`
    let order = orderOf(keys)
    let after = sql`1`
    if (read && 'cursor' in read) after = rowsAfter(keys, readCursor(keys, read.cursor))
    if (leafRows) {
        const leaves = leafStep(rows, leafRows.leaves, names)
        steps.push(leaves)
        // The rows are the outer loop, and each finds its group in the short list
        const isIn = isSame(names.map(name => [`of${name}`, name] as const))
        found = sql`${found} CROSS JOIN ${leaves.name} ON ${isIn}`
        order = sql`${alias(LEAF)}, ${order}`
        after = leavesAfter(keys, leafRows)
    }
    return {
        keys,
        cells,
        label: labelPlan,
        statement: statement(
            sources,
            sql`SELECT * FROM ${found} WHERE ${after} ORDER BY ${order} LIMIT ${limit + 1}`,
            steps
        ),
    }
}
