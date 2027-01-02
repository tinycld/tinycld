import { textBound } from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import type { GroupKey } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import {
    currencyName,
    isSame,
    keyName,
    keysOf,
    levelNames,
} from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    type Probe,
    type ReportRows,
    runningNodes,
    type Window,
} from '@tinycld/core/server/internal/reports/engine/compile/report'
import { ROW_ID, Select } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    labelKey,
    labelOf,
    shownOf,
} from '@tinycld/core/server/internal/reports/engine/compile/shown'
import {
    blankFor,
    type Code,
    cellSql,
    type SqlValue,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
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
    /** The name of the mark for a cell that would add amounts of two currencies. */
    readonly mixed?: string
    /** It reads the rows before it, so no row can sort by it. */
    readonly isRunning?: boolean
}

/** The name of a mark: true for a row where the condition or the sort key at `at` is unknown for its currencies. */
export interface ProbePlan {
    readonly at: string
    readonly name: string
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
    /** The JSON of them for a long list: as values it takes many times the memory. */
    readonly leaves: readonly GroupKey[] | string
    /** The sort values of the last row that a page before had, by the place of its group in `leaves`. */
    readonly after: ReadonlyMap<number, readonly KeyValue[]>
}

export interface PageInput {
    readonly viewSort: readonly ViewSort[]
    readonly limit: number
    /** Which rows. Without it, all of them from the start. */
    readonly rows?: { readonly cursor: string } | LeafRows | { readonly ids: readonly string[] }
    /** For the percents of the whole report, by the text of their formula. */
    readonly wholes?: Window['wholes']
    /** All rows go into a file: it has no next page, and its rows open nothing. */
    readonly isFile?: boolean
    /**
     * For a page of a file: it ends with the row whose texts go past this number of bytes, and has its sort values,
     * where the next one starts. An answer of a statement is in the memory of a call as a whole.
     */
    readonly mostText?: number
}

/** The least and the greatest currency of the amounts whose totals do not tell them, in one row. */
export interface CodesPlan {
    readonly statement: Statement
    readonly columns: readonly { readonly id: string; readonly names: readonly string[] }[]
}

export interface PagePlan {
    readonly statement: Statement
    readonly keys: readonly SortKey[]
    readonly cells: readonly CellPlan[]
    readonly label?: LabelPlan
    readonly isLabelRunning: boolean
    readonly probes: readonly ProbePlan[]
    /** Only for a file, and only when there is such an amount. */
    readonly codes?: CodesPlan
}

const LABEL = 'lab'
export const OPEN = 'opn'
/** The name of the place of the group of a row in `leaves`. */
export const LEAF = 'leaf'

/** The name of the id that the child rows of a row link back to. */
export const NEXT = 'nxt'

const codeOf = (select: Select, code: Code | undefined, name: string) =>
    code && 'id' in code ? select.add(name, code.fragment) : undefined

/** How a value names a row: a record by its label. */
export function labelPlanOf(select: Select, value: SqlValue, name: string): LabelPlan {
    const shown = value.target ? labelOf(value) : value
    return {
        type: shown.options || shown.shown ? 'text' : shown.type,
        options: shown.options,
        value: select.add(name, shown.shown ?? shown.fragment),
        code: shown.code,
        codeName: codeOf(select, shown.code, `${name}k`),
        id: value.target && select.add(`${name}id`, value.fragment),
    }
}

/** `tone`: the condition of the tone of the cell. */
export function cellPlanOf(
    select: Select,
    plan: ColumnPlan,
    index: number,
    value: SqlValue,
    tone?: Expression
): CellPlan {
    const { type, options, code, isRunning } = value
    const blank = blankFor(value)
    return {
        plan,
        isRunning,
        mixed: blank && select.add(`mix${index}`, blank),
        type,
        options,
        value: select.add(`d${index}`, cellSql(value)),
        code,
        codeName: codeOf(select, code, `k${index}`),
        label: value.target && labelPlanOf(select, value, `l${index}`),
        tone: tone && select.add(`n${index}`, tone),
    }
}

const cellOf = (rows: ReportRows, select: Select, plan: ColumnPlan, index: number) =>
    cellPlanOf(select, plan, index, rows.cell(plan), plan.tone && rows.cell(plan.tone).fragment)

const kindOf = (type: ResultType): SortKey['kind'] => {
    if (type === '') return undefined
    return isNumeric(type) || type === 'datetime' ? 'number' : 'text'
}

/** The values that one key of a sort is: what the reader sees first, then the value itself. */
export function* sortValues(value: SqlValue, isNatural = false) {
    const hasLabel = value.options || value.shown
    const shown = value.target
        ? labelKey(value)
        : hasLabel && { ...value, type: 'text' as const, fragment: shownOf(value) }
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

/** `own`: those of the definition, for the values that read the rows before. */
function sortKeys(rows: ReportRows, select: Select, viewSort: readonly ViewSort[]) {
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
    const ofView = keys.length
    for (const { column, formula, at, isDescending } of rows.plan.sort) {
        const value = formula ? rows.formula(formula, at) : column && rows.cell(column)
        if (!value) continue
        const of = formula ? `=${JSON.stringify(formula)}` : (column?.column.id ?? '')
        add(of, value, isDescending)
        const blank = blankFor(value)
        if (blank) rows.probe(at, blank)
    }
    keys.push({
        of: 'id',
        name: ROW_ID,
        column: sql`${alias(ROW_ID)}`,
        isDescending: false,
        kind: 'text',
    })
    return { keys, own: keys.slice(ofView) }
}

/** Compiles the values that read more rows than their own, before the page takes its rows. */
function compileRunning(
    rows: ReportRows,
    select: Select,
    own: readonly SortKey[],
    wholes: Window['wholes'] = new Map()
) {
    const nodes = runningNodes(rows.plan)
    if (nodes.length === 0) return false
    rows.seal(select.list)
    const currencies = Array.from(rows.currencyKeys, (_, i) => sql`${alias(currencyName(i))}`)
    const keys = rows.plan.groups.map((_, i) => sql`${alias(keyName(i))}`)
    const parent = [...keys, ...currencies]
    rows.compileRunning(nodes, {
        parent: parent.length > 0 ? sql.join(parent, ', ') : sql`1`,
        currencies,
        order: orderOf(own),
        wholes,
    })
    rows.seal()
    return true
}

/** Adds the keys of the groups to each row, and reads only the rows that can be in an open one. */
function addGroupKeys(rows: ReportRows, select: Select, leaves: LeafRows['leaves']) {
    const { groups, currencies } = keysOf(rows)
    for (const [i, { fragment: key, stored }] of groups.entries()) {
        select.add(keyName(i), key)
        // A long list has most of the rows, so an index does not help
        const isLong = typeof leaves === 'string'
        if (rows.plan.groups[i]?.group.bucket || isLong || leaves.length === 0) continue
        const values = new Set(leaves.map(leaf => leaf[i]))
        for (const bound of textBound(stored, [...values])) rows.rows.bound(bound)
    }
    for (const [i, { fragment: code }] of currencies.entries()) select.add(currencyName(i), code)
    return levelNames(groups.length, currencies.length)
}

/** The open groups with their places. SQLite reads the list one time. */
function leafStep(rows: ReportRows, leaves: LeafRows['leaves'], names: readonly string[]): Step {
    const keys = names.map((name, i) => sql`value ->> ${i} AS ${alias(`of${name}`)}`)
    const list = typeof leaves === 'string' ? leaves : JSON.stringify(leaves)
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

/** The amounts with a currency of their own that the totals are not apart for. */
function codeRanges(rows: ReportRows, cells: readonly CellPlan[]) {
    const ranges = new Select()
    const columns = cells.flatMap(({ plan: { column }, code, codeName, mixed }, i) => {
        const isTold = !code || !('id' in code) || rows.currencyKeys.has(code.id)
        if (isTold || !codeName || column.hidden || column.detail === 'blank') return []
        // A cell that is blank for its currencies has none
        const isBlank = mixed ? sql`${alias(mixed)}` : sql`0`
        const own = sql`(CASE WHEN NOT coalesce(${isBlank}, 0) THEN nullif(${alias(codeName)}, '') END)`
        const names = [
            ranges.add(`lo${i}`, sql`min(${own})`),
            ranges.add(`hi${i}`, sql`max(${own})`),
        ]
        return [{ id: column.id, names }]
    })
    return columns.length > 0 ? { list: ranges.list, columns } : undefined
}

/** One page of the detail rows, and one row more when there is a next page. */
export function compilePage(rows: ReportRows, input: PageInput): PagePlan {
    const { viewSort, limit, rows: read, isFile = false, mostText } = input
    const { columns, spec, groups } = rows.plan
    const select = new Select()
    select.add(ROW_ID, sql`${rows.rows.id([])}`)
    const leafRows = read && 'leaves' in read ? read : undefined
    const isGrouped = groups.length > 0 || runningNodes(rows.plan).length > 0
    const names = isGrouped ? addGroupKeys(rows, select, leafRows?.leaves ?? []) : []
    const { keys, own } = sortKeys(rows, select, viewSort)
    if (read && 'ids' in read) {
        const field = { key: 'id', label: '', type: 'relation' as const }
        for (const bound of textBound({ key: 'id', isLink: false, field }, read.ids)) {
            rows.rows.bound(bound)
        }
    }
    let after = sql`1`
    if (read && 'cursor' in read) after = rowsAfter(keys, readCursor(keys, read.cursor))
    if (leafRows) after = leavesAfter(keys, leafRows)
    const leaves = leafRows && leafStep(rows, leafRows.leaves, names)
    const order = leaves ? sql`${alias(LEAF)}, ${orderOf(keys)}` : orderOf(keys)
    const isSealed = compileRunning(rows, select, own, input.wholes) || rows.sealMarks(select.list)
    // The rows of the page. The cells come after it, so a lookup is computed for these rows only
    rows.computed.gate(rows.names.next('s'), all => {
        const list = isSealed ? sql`*` : sql`*, ${select.list}`
        const found = sql`(SELECT ${list} FROM ${all})`
        // The rows are the outer loop, and each finds its group in the short list
        const isIn = isSame(names.map(name => [`of${name}`, name] as const))
        const from = leaves ? sql`${found} CROSS JOIN ${leaves.name} ON ${isIn}` : found
        return sql`SELECT * FROM (SELECT * FROM ${from} WHERE ${after} ORDER BY ${order} LIMIT ${limit + 1})`
    })

    const shown = new Select()
    // Only a cursor reads the sort values, and the place of its group tells the group of a row
    const unread = new Set(
        isFile && mostText === undefined
            ? [...keys.map(({ name }) => name), ...groups.map((_, i) => keyName(i))]
            : []
    )
    unread.delete(ROW_ID)
    for (const name of [...select.names, ...(leaves ? [LEAF] : [])]) {
        if (!unread.has(name)) shown.add(name, sql`${alias(name)}`)
    }
    const cells = columns.flatMap((plan, index) =>
        plan.nest > 0 || plan.toneOf ? [] : [cellOf(rows, shown, plan, index)]
    )
    const { label, open } = spec.detail ?? {}
    const labelValue = label && rows.formula(label, 'detail.label')
    const labelPlan = labelValue && labelPlanOf(shown, labelValue, LABEL)
    if (open && !isFile) shown.add(OPEN, rows.formula(open, 'detail.open', true).fragment)
    const [nest] = rows.plan.nest
    if (nest) shown.add(NEXT, sql`${rows.rows.id(nest.hops.slice(0, -1))}`)
    const probes = addProbes(shown, [...rows.sealed, ...rows.takeMarks()])
    const ranges = isFile ? codeRanges(rows, cells) : undefined
    const { sources, steps, from, where } = rows.finish()
    const all = [...(leaves ? [leaves] : []), ...steps]
    const found = sql`SELECT ${shown.list} FROM ${from} WHERE ${where}`
    return {
        codes: ranges && {
            columns: ranges.columns,
            statement: statement(
                sources,
                sql`SELECT ${ranges.list} FROM (SELECT ${shown.list} FROM ${from} WHERE ${where})`,
                all
            ),
        },
        keys,
        cells,
        probes,
        label: labelPlan,
        isLabelRunning: labelValue?.isRunning === true,
        statement: statement(
            sources,
            mostText === undefined
                ? sql`${found} ORDER BY ${order}`
                : cutByText(found, shown.names, order, mostText),
            all
        ),
    }
}

/** The rows of `found` in their order, up to the one whose texts go past `most` bytes. */
function cutByText(
    found: Expression,
    names: readonly string[],
    order: Expression,
    most: number
): Expression {
    const bytes = names.map(name => sql`coalesce(length(CAST(${alias(name)} AS BLOB)), 0)`)
    const sized = sql`SELECT *, ${sql.join(bytes, ' + ')} AS rowsize FROM (${found})`
    const summed = sql`SELECT *, sum(rowsize) OVER (ORDER BY ${order} ROWS UNBOUNDED PRECEDING) - rowsize AS rowsbefore FROM (${sized})`
    return sql`SELECT * FROM (${summed}) WHERE rowsbefore < ${most} ORDER BY ${order}`
}

/** Adds the marks to the rows of a statement. */
export const addProbes = (select: Select, probes: readonly Probe[]): ProbePlan[] =>
    probes.map(({ at, mark }, i) => ({ at, name: select.add(`probe${i}`, mark) }))
