import {
    aggregateSql,
    averageOf,
    type ReportRows,
} from '@tinycld/core/server/internal/reports/engine/compile/report'
import {
    labelKey,
    labelOf,
    optionLabel,
} from '@tinycld/core/server/internal/reports/engine/compile/shown'
import {
    type Code,
    NotBuilt,
    type SqlValue,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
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
import { hasPath } from '@tinycld/core/shared/internal/reports/definition/checker'
import type { ColumnPlan, ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import { isNumeric } from '@tinycld/core/shared/internal/reports/definition/values'
import type { Aggregate, SelectOption } from '@tinycld/core/shared/internal/reports/types'

// The two statements of a report with no groups: a page of the detail rows, and the totals.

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

export interface PageInput {
    readonly viewSort: readonly ViewSort[]
    readonly limit: number
    readonly cursor?: string
}

export interface PagePlan {
    readonly statement: Statement
    readonly keys: readonly SortKey[]
    readonly cells: readonly CellPlan[]
    readonly label?: LabelPlan
}

export const ROW_ID = 'rid'
const LABEL = 'lab'
export const OPEN = 'opn'

class Select {
    readonly #items: Expression[] = []

    add(name: string, value: Expression): string {
        this.#items.push(sql`${value} AS ${alias(name)}`)
        return name
    }

    get list(): Expression {
        return sql.join(this.#items, ', ')
    }
}

const codeOf = (select: Select, code: Code | undefined, name: string) =>
    code && 'id' in code ? select.add(name, code.fragment) : undefined

function cellOf(rows: ReportRows, select: Select, plan: ColumnPlan, index: number): CellPlan {
    const value = rows.cell(plan)
    const label = value.target && labelOf(value)
    const { type, options, code } = value
    return {
        plan,
        type,
        options,
        value: select.add(`d${index}`, value.fragment),
        code,
        codeName: codeOf(select, code, `k${index}`),
        label: label && {
            type: label.options ? 'text' : label.type,
            options: label.options,
            value: select.add(`l${index}`, label.fragment),
            code: label.code,
            codeName: codeOf(select, label.code, `m${index}`),
        },
        tone: plan.tone && select.add(`n${index}`, rows.cell(plan.tone).fragment),
    }
}

function detailLabel(rows: ReportRows, select: Select, node: SpecNode): LabelPlan {
    const value = rows.formula(node, 'detail.label')
    const shown = value.target ? labelOf(value) : value
    return {
        type: shown.options ? 'text' : shown.type,
        options: shown.options,
        value: select.add(LABEL, shown.fragment),
        code: shown.code,
        codeName: codeOf(select, shown.code, `${LABEL}k`),
        id: value.target && select.add(`${LABEL}id`, value.fragment),
    }
}

const kindOf = (type: ResultType): SortKey['kind'] => {
    if (type === '') return undefined
    return isNumeric(type) || type === 'datetime' ? 'number' : 'text'
}

/** The values that one key of a sort is: what the reader sees first, then the value itself. */
function* keyValues(value: SqlValue, isNatural: boolean) {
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
        for (const { part, fragment: key, kind } of keyValues(value, isNatural)) {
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

/** One page of the detail rows, and one row more when there is a next page. */
export function compilePage(rows: ReportRows, { viewSort, limit, cursor }: PageInput): PagePlan {
    const { columns, spec } = rows.plan
    const select = new Select()
    select.add(ROW_ID, sql`${rows.rows.id([])}`)
    const keys = sortKeys(rows, select, viewSort)
    const cells = columns.flatMap((plan, index) =>
        plan.nest > 0 || plan.toneOf ? [] : [cellOf(rows, select, plan, index)]
    )
    const { label, open } = spec.detail ?? {}
    const labelPlan = label && detailLabel(rows, select, label)
    if (open) select.add(OPEN, rows.formula(open, 'detail.open').fragment)
    const after = cursor === undefined ? sql`1` : rowsAfter(keys, readCursor(keys, cursor))
    const { sources, steps, from, where } = rows.finish()
    return {
        keys,
        cells,
        label: labelPlan,
        statement: statement(
            sources,
            sql`SELECT * FROM (SELECT ${select.list} FROM ${from} WHERE ${where})
                WHERE ${after} ORDER BY ${orderOf(keys)} LIMIT ${limit + 1}`,
            steps
        ),
    }
}

export interface TotalsPlan {
    readonly statement: Statement
    /** The currencies that the totals are apart for, and the source of their amounts. */
    readonly currencies: readonly { readonly id: string; readonly of?: SourceDefinition }[]
    /** The names of these currencies in the rows. */
    readonly names: readonly string[]
    /** The names of the totals, by the id of the column. */
    readonly totals: ReadonlyMap<string, string>
}

type Plain = Exclude<Aggregate, 'avg'>

/** The totals: one row, or one for each currency. */
export function compileTotals(rows: ReportRows): TotalsPlan {
    // The values of the rows, then the totals of these values, then what is computed from the totals. SQLite would write a
    // total again in each place that reads it.
    const [values, totals, results] = [new Select(), new Select(), new Select()]
    // Also a hidden column gives a currency, so each column is read before
    for (const plan of rows.plan.columns) if (plan.nest === 0) rows.cell(plan)
    for (const { formula, at } of rows.plan.sort) if (formula) rows.formula(formula, at)
    const { label, open } = rows.plan.spec.detail ?? {}
    if (label) rows.formula(label, 'detail.label')
    if (open) rows.formula(open, 'detail.open')

    const codes = [...rows.currencyKeys.values()].map(code => code.fragment)
    const names = codes.map((_, i) => `f${i}`)
    for (const [i, name] of names.entries()) {
        values.add(name, codes[i] ?? sql`NULL`)
        totals.add(name, sql`${alias(name)}`)
        results.add(name, sql`${alias(name)}`)
    }
    let count = 0
    const total = (aggregate: Plain, value: Expression) => {
        count += 1
        const [read, name] = [`e${count}`, `a${count}`]
        values.add(read, value)
        totals.add(name, aggregateSql(aggregate, sql`${alias(read)}`))
        return sql`${alias(name)}`
    }
    const byColumn = new Map<string, string>()
    for (const [index, plan] of rows.plan.columns.entries()) {
        const result =
            plan.nest === 0 && !rows.plan.spec.noTotal && totalOf(rows, plan, total, codes)
        if (result) byColumn.set(plan.column.id, results.add(`d${index}`, result))
    }
    if (count === 0) totals.add('a0', sql`count(${alias(ROW_ID)})`)
    if (byColumn.size === 0 && names.length === 0) results.add('a0', sql`${alias('a0')}`)
    values.add(ROW_ID, sql`${rows.rows.id([])}`)

    const { sources, steps, from, where } = rows.finish()
    const [read, totalled] = [rows.names.next('s'), rows.names.next('s')]
    const keys = names.map(name => sql`${alias(name)}`)
    const grouped = keys.length > 0 ? sql`GROUP BY ${sql.join(keys, ', ')}` : sql``
    const more: Step[] = [
        { name: read, select: sql`SELECT ${values.list} FROM ${from} WHERE ${where}` },
        { name: totalled, select: sql`SELECT ${totals.list} FROM ${read} ${grouped}` },
    ]
    return {
        currencies: [...rows.currencyKeys.values()].map(({ id, of }) => ({ id, of })),
        names,
        totals: byColumn,
        statement: statement(sources, sql`SELECT ${results.list} FROM ${totalled}`, [
            ...steps,
            ...more,
        ]),
    }
}

function totalOf(
    rows: ReportRows,
    plan: ColumnPlan,
    total: (aggregate: Plain, value: Expression) => Expression,
    codes: readonly Expression[]
): Expression | null {
    const { aggregate, writeIn, rollup } = plan.column
    if (plan.toneOf || writeIn) return null
    if (rollup || plan.column.total === 'rows') throw new NotBuilt('total of another form')
    if (hasPath(plan) && plan.totalHop >= 0) {
        const { value, parent, sum, count } = rows.linkTotal(plan)
        // Two rows can have one parent, and its linked rows count one time
        const once = (one: Expression) => {
            if (plan.totalHop === 0) return one
            const group = sql.join([...codes, sql`${parent}`], ', ')
            const isFirst = sql`row_number() OVER (PARTITION BY ${group} ORDER BY ${rows.rows.id([])}) = 1`
            return sql`(CASE WHEN ${parent} IS NOT NULL AND ${isFirst} THEN ${one} END)`
        }
        if (sum && count) {
            return averageOf(total('sum', once(sum)), total('sum', once(count)), plan.scale)
        }
        const isExtreme = aggregate === 'min' || aggregate === 'max'
        return total(isExtreme ? aggregate : 'sum', once(value))
    }
    if (!aggregate) {
        if (hasPath(plan)) return null
        throw new NotBuilt('total of a formula')
    }
    const { fragment: value } = rows.cell(plan)
    if (aggregate !== 'avg') return total(aggregate, value)
    return averageOf(total('sum', value), total('count', value), plan.scale)
}
