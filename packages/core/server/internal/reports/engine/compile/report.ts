import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { numberOf } from '@tinycld/core/server/internal/reports/engine/compile/operators'
import {
    type CurrencyUse,
    codeOfPath,
    RowPlace,
    readPath,
    SourceRows,
} from '@tinycld/core/server/internal/reports/engine/compile/place'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    anyOf,
    blankFor,
    type Code,
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type Expression,
    type Name,
    type Source,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { divide, percent, round } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { checkerOf } from '@tinycld/core/shared/internal/reports/definition/check'
import {
    formulaOf,
    hasPath,
    recordCurrencyId,
} from '@tinycld/core/shared/internal/reports/definition/checker'
import {
    evaluate,
    isAggregate,
    isRunning,
} from '@tinycld/core/shared/internal/reports/definition/context'
import { bindPath } from '@tinycld/core/shared/internal/reports/definition/paths'
import {
    type BoundPath,
    type ColumnPlan,
    formulaAt,
    hopsKey,
    type Plan,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecHop, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import { aggregateType, sumType } from '@tinycld/core/shared/internal/reports/definition/values'
import { walk } from '@tinycld/core/shared/internal/reports/definition/walk'
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

/** The rows at the end of a link to more than one record, totalled for each parent. */
interface LinkTotals {
    readonly rows: RowSet
    readonly name: Name
    readonly parentId: Name
    readonly parent: Name
    readonly isRequired: boolean
    readonly values: { readonly name: Name; readonly total: Expression }[]
}

/** The total of a column over the linked rows, and what an average is made of. */
export interface LinkTotal {
    readonly value: Expression
    readonly parent: Name
    readonly sum?: Expression
    readonly count?: Expression
}

/** `mark` is true for a row where the condition or the sort key at `at` reads an amount that is blank for its currencies. */
export interface Probe {
    readonly at: string
    readonly mark: Expression
}

/** The total of the whole report for a percent of it: one figure for each combination of currencies. */
export type Whole = readonly {
    readonly codes: readonly (string | null)[]
    readonly sum: number | null
    /** An amount that is blank for its currencies is missing in it. */
    readonly isMixed: boolean
}[]

/** What the running values of the detail rows read. The rows have these names. */
export interface Window {
    readonly parent: Expression
    readonly currencies: readonly Expression[]
    readonly order: Expression
    /** By the text of the formula that the percent is of. */
    readonly wholes: ReadonlyMap<string, Whole>
}

const NOTHING = sql`NULL`

const AGGREGATE_SQL: Record<Exclude<Aggregate, 'avg'>, (value: Expression) => Expression> = {
    // A sum of no rows is 0
    sum: value => sql`coalesce(sum(${value}), 0)`,
    count: value => sql`count(${value})`,
    countDistinct: value => sql`count(DISTINCT ${value})`,
    min: value => sql`min(${value})`,
    max: value => sql`max(${value})`,
}

export const aggregateSql = (aggregate: Exclude<Aggregate, 'avg'>, value: Expression) =>
    AGGREGATE_SQL[aggregate](value)

/** How a total reads a value: a count counts one that is blank only for its currencies. */
export function countedValue(op: Aggregate, value: SqlValue): SqlValue {
    const blank = blankFor(value)
    if (!blank || (op !== 'count' && op !== 'countDistinct')) return { ...value, isMixed: blank }
    const fragment = sql`(CASE WHEN ${blank} THEN 1 ELSE ${value.fragment} END)`
    return { type: value.type, fragment }
}

export const isShownBlank = ({ column }: ColumnPlan) => column.detail === 'blank'

/** The formulas that the detail rows show, with the columns that they read. */
function* detailFormulas({ columns, spec }: Plan) {
    for (const plan of columns) {
        const { formula } = plan.column
        if (formula && plan.nest === 0 && !isShownBlank(plan)) yield { node: formula, at: plan.at }
    }
    const { label, open } = spec.detail ?? {}
    if (label) yield { node: label, at: 'detail.label' }
    if (open) yield { node: open, at: 'detail.open' }
}

/** The running values and the percents that the detail rows read, each one time. */
export function runningNodes(plan: Plan): FormulaPlace[] {
    const found = new Map<string, FormulaPlace>()
    const seen = new Set<string>()
    for (const place of detailFormulas(plan)) addRunning(plan, place, found, seen)
    return [...found.values()]
}

interface FormulaPlace {
    readonly node: SpecNode
    readonly at: string
}

/** `seen`: the columns that were read. */
function addRunning(
    plan: Plan,
    { node: from, at: start }: FormulaPlace,
    found: Map<string, FormulaPlace>,
    seen: Set<string>
) {
    walk(from, start, plan.lookups, (node, at) => {
        if (isRunning(node)) found.set(JSON.stringify(node), { node, at })
        const column = node.col ? plan.byId.get(node.col) : undefined
        const { id = '', formula } = column?.column ?? {}
        if (!column || !formula || seen.has(id)) return
        seen.add(id)
        addRunning(plan, { node: formula, at: formulaAt(column) }, found, seen)
    })
}

/** The rows of a report as one statement reads them: the sets behind the barrier, and the steps that compute on them. */
export class ReportRows extends SourceRows {
    /** The currencies that the totals are apart for, by their id. */
    readonly currencyKeys = new Map<string, Exclude<Code, { source: SourceDefinition }>>()
    readonly #totals = new Map<string, LinkTotals>()
    readonly #linkTotals = new Map<string, LinkTotal>()
    /** On the rows after the last `seal`. */
    #marks: Probe[] = []
    /** Each mark here is one value for all rows. */
    readonly #sealed: Probe[] = []
    #window?: Window

    constructor(
        readonly plan: Plan,
        tables: ReadonlyMap<string, SourceTable>,
        facts: Facts
    ) {
        super(checkerOf(plan), tables, facts, plan.base.key)
        this.rows.id([])
        // The currencies of the columns come first: their order is that of the totals
        for (const column of plan.columns) {
            if (hasPath(column) && column.nest === 0) this.column(column, 'key')
        }
        this.#compileFilter()
    }

    #compileFilter() {
        const { filter } = this.plan.spec
        if (!filter) return
        const place = new ReportPlace(this, 'read', { isFilter: true })
        const { value: condition } = this.computed.track(() => evaluate(place, filter, 'filter'))
        if (condition.isUnset) return
        // The reader learns of it also where another term of the condition decided
        if (condition.isUnknown) this.probe('filter', condition.isUnknown)
        // The marks are of the rows before the filter
        this.seal()
        this.computed.filter(condition.fragment)
        for (const bound of condition.bounds ?? []) this.rows.bound(bound)
    }

    // What the reader learns of amounts that are blank for their currencies

    probe(at: string, mark: Expression) {
        this.#marks.push({ at, mark })
    }

    /** Fewer rows go on after this: the marks up to here are one value for all rows before. `list`: more columns of the rows. */
    seal(list?: Expression) {
        const marks = this.takeMarks()
        if (marks.length === 0 && !list) return
        const name = this.names.next('s')
        const columns = list ? [sql`*`, list] : [sql`*`]
        for (const { at, mark } of marks) {
            const column = this.names.next('m')
            columns.push(sql`${mark} AS ${column}`)
            this.#sealed.push({ at, mark: sql`(SELECT max(${column}) FROM ${name})` })
        }
        this.computed.gate(name, rows => sql`SELECT ${sql.join(columns, ', ')} FROM ${rows}`)
    }

    /** As `seal`, only when there is a mark. */
    sealMarks(list: Expression): boolean {
        if (this.#marks.length === 0) return false
        this.seal(list)
        return true
    }

    /** The marks of each row. */
    takeMarks(): Probe[] {
        const marks = this.#marks
        this.#marks = []
        return marks
    }

    get sealed(): readonly Probe[] {
        return this.#sealed
    }

    // The currencies

    addCurrency = (code: Code) => {
        if ('id' in code && !this.currencyKeys.has(code.id)) {
            this.currencyKeys.set(code.id, code)
        }
    }

    /**
     * Finds the currencies of the amounts in the formulas, after those of the columns. Each statement of a report calls it
     * first, so its groups have the same currencies in the same order.
     */
    findCurrencies() {
        const formulas = this.#totalledFormulas()
        const seen = new Set<string>()
        for (const { node } of formulas) this.#findOfPaths(node, seen)
        for (const { column, group } of this.plan.groups) {
            if (group.bucket) continue
            const { type, code } = this.cell(column)
            if (type === 'money' && code) this.addCurrency(code)
        }
        const inTotals = new Set<string>()
        for (const { node, at, isTotal } of formulas) {
            this.#findInTotals(node, at, isTotal, inTotals)
        }
    }

    #totalledFormulas() {
        const { columns, groups, sort, spec } = this.plan
        const found: { node: SpecNode; at: string; isTotal: boolean }[] = []
        const add = (node: SpecNode | undefined, at: string, isTotal = false) => {
            if (node) found.push({ node, at, isTotal })
        }
        for (const plan of columns) {
            if (hasPath(plan) || plan.nest > 0) continue
            const { aggregate, total } = plan.column
            add(formulaOf(plan), formulaAt(plan), Boolean(aggregate) || total === 'rows')
        }
        for (const { column, at } of columns) add(column.rollup, `${at}.rollup`)
        for (const { group, at } of groups) {
            const { label, having, inline, muted, opening } = group
            for (const [part, node] of Object.entries({ label, having, inline, muted })) {
                add(node, `${at}.${part}`)
            }
            for (const [id, node] of Object.entries(opening?.cells ?? {})) {
                add(node, `${at}.opening.cells.${id}`)
            }
        }
        for (const { formula, at } of sort) add(formula, at)
        add(spec.detail?.label, 'detail.label')
        add(spec.detail?.open, 'detail.open')
        return found
    }

    #findOfPaths(node: SpecNode, seen: Set<string>) {
        // A lookup and an `exists` have amounts of other rows
        if (node.record || ['lookup', 'exists', 'notExists'].includes(node.op ?? '')) return
        if (node.path) {
            const code = codeOfPath(this.rows, bindPath(this.plan, this.plan.base, node.path, ''))
            if (code) this.addCurrency(code)
        }
        const column = node.col && !seen.has(node.col) && this.plan.byId.get(node.col)
        if (column) {
            seen.add(column.column.id)
            if (column.column.formula) this.#findOfPaths(column.column.formula, seen)
        }
        for (const arg of node.args ?? []) this.#findOfPaths(arg, seen)
    }

    /** The total of an amount of a record or a lookup is apart for each currency of it: as `Checker.findCurrencies`. */
    #findInTotals(node: SpecNode, at: string, isTotal: boolean, seen: Set<string>) {
        if (isTotal && (node.record || node.op === 'lookup')) {
            const id = node.record
                ? recordCurrencyId(node.record, node.path ?? [])
                : this.checker.lookupCurrencyId(node)
            const { code } = evaluate<SqlValue>(new ReportPlace(this, 'read'), node, at)
            // A lookup of an amount of the row around has the currency of that row
            if (code && 'id' in code && (code.id === id || code.isAround)) this.addCurrency(code)
        } else if (isTotal && node.col && !seen.has(node.col)) {
            const plan = this.plan.byId.get(node.col)
            if (plan?.column.formula && !plan.column.aggregate) {
                seen.add(node.col)
                this.#findInTotals(plan.column.formula, formulaAt(plan), true, seen)
            }
        }
        const isInside = isTotal || isAggregate(node) || isRunning(node)
        for (const [i, arg] of (node.args ?? []).entries()) {
            this.#findInTotals(arg, `${at}.args.${i}`, isInside, seen)
        }
    }

    // The links to more than one record

    #link(path: BoundPath, index: number): LinkTotals {
        const hop = path.hops[index]
        const key = hopsKey(path.hops.slice(0, index + 1))
        const known = this.#totals.get(key)
        if (known) return known
        if (!hop) throw new Error('the path has no such link')
        const parents = path.hops.slice(0, index)
        const rows = this.linkedRows(this.rows, parents, hop)
        const totals: LinkTotals = {
            rows,
            name: this.names.next('g'),
            parentId: this.names.next('q'),
            parent: this.rows.id(parents),
            isRequired: hop.required,
            values: [],
        }
        this.#totals.set(key, totals)
        return totals
    }

    /** The total over the linked rows, for a column with a link to more than one record. */
    linkTotal(column: ColumnPlan & { path: BoundPath }): LinkTotal {
        const known = this.#linkTotals.get(column.column.id)
        if (known) return known
        const { path, totalHop, scale } = column
        const link = this.#link(path, totalHop)
        const { fragment: value } = readPath(link.rows, {
            ...path,
            hops: path.hops.slice(totalHop + 1),
        })
        const add = (aggregate: Exclude<Aggregate, 'avg'>) => {
            const name = this.names.next('y')
            link.values.push({ name, total: aggregateSql(aggregate, value) })
            // A parent with no linked row has no row in the totals
            const isFigure = aggregate === 'sum' || aggregate === 'count'
            return isFigure ? sql`coalesce(${name}, 0)` : sql`${name}`
        }
        const aggregate = column.column.aggregate ?? 'count'
        let total: LinkTotal
        if (aggregate === 'avg') {
            const [sum, count] = [add('sum'), add('count')]
            total = { value: averageOf(sum, count, scale), sum, count, parent: link.parent }
        } else total = { value: add(aggregate), parent: link.parent }
        this.#linkTotals.set(column.column.id, total)
        return total
    }

    // The values of one row

    /** The value of a column on one row. */
    column(plan: ColumnPlan, use: CurrencyUse = 'key', isIdText = false): SqlValue {
        const kind = hasPath(plan) ? 'path' : `${use}${isIdText}`
        return this.computed.keep(`column:${kind}:${plan.column.id}`, () =>
            this.#withLabel(
                plan,
                hasPath(plan) ? this.#pathColumn(plan) : this.#formula(plan, use, isIdText)
            )
        )
    }

    #pathColumn(plan: ColumnPlan & { path: BoundPath }): SqlValue {
        const type = this.checker.pathColumn(plan)
        if (plan.totalHop < 0)
            return readPath(this.rows, plan.path, { type, addKey: this.addCurrency })
        // The checks take no total over a link of amounts with a currency field
        const code = type.type === 'money' ? { source: plan.path.source } : undefined
        return { ...type, fragment: this.linkTotal(plan).value, code }
    }

    #formula(plan: ColumnPlan, use: CurrencyUse, isIdText: boolean): SqlValue {
        const place = new ReportPlace(this, use, { isIdText })
        return withBlank(evaluate<SqlValue>(place, formulaOf(plan), formulaAt(plan)))
    }

    /** A column can choose the field that shows its records. */
    #withLabel({ column }: ColumnPlan, value: SqlValue): SqlValue {
        const { labelField } = column
        const { label } = value
        return labelField && label ? { ...value, label: () => label(labelField) } : value
    }

    /** The value of a column that a formula reads: each cell is computed one time. */
    readColumn(id: string, at: string, use: CurrencyUse, isIdText = false): SqlValue {
        const plan = this.checker.columnPlan(id, at)
        if (hasPath(plan)) return this.column(plan)
        return this.computed.once(`read:${isIdText}:${id}`, () => this.column(plan, use, isIdText))
    }

    /** The value of a column for a cell: the computed one when a formula reads it too. */
    cell(plan: ColumnPlan): SqlValue {
        const value = this.column(plan)
        const { id } = plan.column
        return this.computed.has(`read:false:${id}`) ? this.readColumn(id, plan.at, 'key') : value
    }

    /** `isIdText`: a text has the id of a record, not its label. */
    formula(node: SpecNode, at: string, isIdText = false): SqlValue {
        return withBlank(evaluate<SqlValue>(new ReportPlace(this, 'key', { isIdText }), node, at))
    }

    /** The field of the record of a group, through the group's own column. */
    record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        const { index, path: bound } = this.checker.recordPath(group, path, at)
        const { column } = this.plan.groups[index] ?? {}
        if (!column) throw new Error('a record has a group')
        const value = hasPath(column)
            ? readPath(this.rows, bound, { before: column.path.hops })
            : readPath(this.#records(index, column, bound.source), bound)
        return recordValue(value, group, path)
    }

    /** The records that a computed key names. The first link of the path starts at `source`. */
    #records(index: number, column: ColumnPlan, source: SourceDefinition): RowSet {
        return this.computed.keep(`records:${index}`, () => {
            const target = this.checker.groupTargets[index] ?? source
            const { fragment } = this.cell(column)
            const key = this.computed.step()(fragment)
            const rows = this.addRows(target.key)
            const id = rows.id([])
            this.computed.join(() => sql`LEFT JOIN ${rows.name} ON ${id} = +${key}`)
            return rows
        })
    }

    // The values that read more rows than their own

    /** Compiles the running values of the detail rows. After it, no more are compiled. */
    compileRunning(nodes: readonly { node: SpecNode; at: string }[], window: Window) {
        this.#window = window
        for (const { node, at } of nodes) this.formula(node, at)
        this.#window = undefined
    }

    running(op: string, arg: SpecNode, at: string, scale: number): SqlValue {
        const key = `running:${op}:${scale}:${JSON.stringify(arg)}`
        const window = this.#window
        // A column that is blank on the detail rows
        if (!window && !this.computed.has(key)) {
            return { ...this.#runningType(op, arg, at), fragment: NOTHING }
        }
        return this.computed.once(key, () => {
            const type = this.#runningType(op, arg, at)
            if (!window || op === 'percentOfSection') return { ...type, fragment: NOTHING }
            const value = this.formula(arg, `${at}.args.0`)
            const [part, blank] = [numberOf(value), blankFor(value)]
            const { parent, order } = window
            // An amount that is blank for its currencies is missing in each figure that it is a part of
            if (op === 'runningSum') {
                const over = sql`(PARTITION BY ${parent} ORDER BY ${order} ROWS UNBOUNDED PRECEDING)`
                const isMixed = blank && sql`max(${blank}) OVER ${over}`
                return { ...type, isMixed, fragment: sql`sum(${part}) OVER ${over}` }
            }
            if (op === 'percentOfParent') {
                const put = this.computed.step()
                const over = sql`(PARTITION BY ${parent})`
                const isMixed = blank && put(sql`max(${blank}) OVER ${over}`)
                const whole = put(sql`sum(${part}) OVER ${over}`)
                return { ...type, isMixed, fragment: percent(part, whole, scale) }
            }
            const { sum, isMixed } = wholeOf(window, JSON.stringify(arg))
            return {
                ...type,
                isMixed: anyOf([blank, isMixed]),
                fragment: percent(part, sum, scale),
            }
        })
    }

    #runningType(op: string, arg: SpecNode, at: string): Pick<SqlValue, 'type' | 'code'> {
        if (op !== 'runningSum') return { type: 'percent' }
        const value = this.formula(arg, `${at}.args.0`)
        return { type: sumType([value]), code: value.code }
    }

    /** All that the last part of a statement reads. Take it after the last value is compiled. */
    finish(): { sources: Source[]; steps: Step[]; from: Expression; where: Expression } {
        const totals = [...this.#totals.values()]
        const steps: Step[] = totals.map(({ rows, name, parentId, values }) => ({
            name,
            select: sql`SELECT ${rows.parentId ?? null} AS ${parentId}, ${sql.join(
                values.map(value => sql`${value.total} AS ${value.name}`),
                ', '
            )} FROM ${rows.name} GROUP BY ${rows.parentId ?? null}`,
        }))
        let from = sql`${this.rows.name}`
        for (const { name, parentId, parent, isRequired } of totals) {
            from = isRequired
                ? sql`${from} JOIN ${name} ON ${parentId} = ${parent}`
                : sql`${from} LEFT JOIN ${name} ON ${parentId} = ${parent}`
        }
        const computed = this.computed.steps(from)
        return {
            sources: this.sources(),
            steps: [...steps, ...computed.steps],
            from: computed.from,
            where: computed.where,
        }
    }
}

/** The figure of the currencies of the row, and its mark when one of the figures has one. */
function wholeOf({ currencies, wholes }: Window, key: string) {
    const whole = wholes.get(key) ?? []
    const read = (part: (one: Whole[number]) => number | null): Expression => {
        if (currencies.length === 0) return sql`${whole[0] ? part(whole[0]) : null}`
        const list = JSON.stringify(whole.map(one => [...one.codes, part(one)]))
        const tests = currencies.map((code, i) => sql`j.value ->> ${i} IS ${code}`)
        return sql`(SELECT j.value ->> ${currencies.length} FROM json_each(${list}) AS j WHERE ${sql.join(tests, ' AND ')})`
    }
    const isAnyMixed = whole.some(one => one.isMixed)
    return {
        sum: read(one => one.sum),
        isMixed: isAnyMixed ? read(one => Number(one.isMixed)) : undefined,
    }
}

/** The amount of a record has the currency of that record, not one of the row. */
export function recordValue(value: SqlValue, group: string, path: readonly SpecHop[]): SqlValue {
    const { code } = value
    if (!code || !('id' in code)) return value
    return { ...value, code: { ...code, id: recordCurrencyId(group, path) } }
}

/** An average of no rows is null, not 0. */
export const averageOf = (sum: Expression, count: Expression, scale: number) =>
    sql`(CASE WHEN ${count} > 0 THEN ${divide(sum, count, scale)} END)`

/** A row of the report: the filter (`read`), and the values of the detail rows (`key`). */
class ReportPlace extends RowPlace {
    override readonly isIdText: boolean

    constructor(
        readonly report: ReportRows,
        readonly use: CurrencyUse,
        { isFilter = false, isIdText = false }: { isFilter?: boolean; isIdText?: boolean } = {}
    ) {
        super(report, report.rows, report.plan.base, isFilter)
        this.isIdText = isIdText
    }

    override probe(at: string, mark: Expression): boolean {
        this.report.probe(at, mark)
        return true
    }

    override column(id: string, at: string): SqlValue {
        return this.report.readColumn(id, at, this.use, this.isIdText)
    }

    override path(path: readonly SpecHop[], at: string): SqlValue {
        const value = super.path(path, at)
        if (this.use === 'key' && value.code) this.report.addCurrency(value.code)
        return value
    }

    override record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        return this.report.record(group, path, at)
    }

    /** On one row, a total is that of its one value. */
    override aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): SqlValue {
        const value = countedValue(op, evaluate<SqlValue>(this, arg, `${at}.args.0`))
        const type = aggregateType(op, value.type, scale)
        const { isMixed, fragment } = value
        const shared = { type, isMixed, code: type === 'money' ? value.code : undefined }
        if (op === 'count' || op === 'countDistinct') {
            return { ...shared, fragment: sql`(${fragment} IS NOT NULL)` }
        }
        if (op === 'sum') return withBlank({ ...shared, fragment: sql`coalesce(${fragment}, 0)` })
        if (op === 'avg') return withBlank({ ...shared, fragment: round(fragment, scale) })
        return withBlank({ ...shared, fragment })
    }

    override running(op: string, arg: SpecNode, at: string, scale: number): SqlValue {
        return this.report.running(op, arg, at, scale)
    }
}
