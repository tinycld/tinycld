import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    type CurrencyUse,
    codeOfPath,
    RowPlace,
    readPath,
    SourceRows,
} from '@tinycld/core/server/internal/reports/engine/compile/place'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    type Code,
    NotBuilt,
    type SqlValue,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type Expression,
    type Name,
    type Source,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { divide, round } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import {
    Checker,
    formulaOf,
    hasPath,
} from '@tinycld/core/shared/internal/reports/definition/checker'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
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
import { aggregateType } from '@tinycld/core/shared/internal/reports/definition/values'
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

interface Computed {
    readonly value: SqlValue
    /** The last step that it reads. 0: it reads the rows only. */
    readonly level: number
}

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

/** The rows of a report as one statement reads them: the sets behind the barrier, and the steps that compute on them. */
export class ReportRows extends SourceRows {
    /** The currencies that the totals are apart for, by their id. */
    readonly currencyKeys = new Map<string, Exclude<Code, { source: SourceDefinition }>>()
    readonly #totals = new Map<string, LinkTotals>()
    /** The formula columns that another formula reads: each cell is computed one time. */
    readonly #computed = new Map<string, Computed>()
    readonly #steps: { name: Name; level: number; fragment: Expression }[] = []
    readonly #values = new Map<string, Computed>()
    readonly #linkTotals = new Map<string, LinkTotal>()
    #filter?: Expression
    /** The step after which the rows are filtered. */
    #filterLevel = 0
    /** The highest step that the formula reads that is compiled now. */
    #level = 0

    constructor(
        readonly plan: Plan,
        tables: ReadonlyMap<string, SourceTable>,
        facts: Facts
    ) {
        super(new Checker(plan), tables, facts, plan.base.key)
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
        const condition = evaluate(new ReportPlace(this, 'read', true), filter, 'filter')
        this.#filterLevel = this.#level
        if (condition.isUnset) return
        this.#filter = condition.fragment
        for (const bound of condition.bounds ?? []) this.rows.bound(bound)
    }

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
        const { columns, groups, sort, spec } = this.plan
        const seen = new Set<string>()
        const find = (node: SpecNode | undefined) => {
            // A lookup and an `exists` have amounts of other rows
            if (!node || node.record || ['lookup', 'exists', 'notExists'].includes(node.op ?? ''))
                return
            if (node.path) {
                const path = bindPath(this.plan, this.plan.base, node.path, '')
                const code = codeOfPath(this.rows, path)
                if (code) this.addCurrency(code)
            }
            const column = node.col && !seen.has(node.col) && this.plan.byId.get(node.col)
            if (column) {
                seen.add(column.column.id)
                find(column.column.formula)
            }
            for (const arg of node.args ?? []) find(arg)
        }
        for (const plan of columns) {
            if (hasPath(plan) || plan.nest > 0) continue
            find(formulaOf(plan))
        }
        for (const { column } of columns) find(column.rollup)
        for (const { group } of groups) {
            const { label, having, inline, muted, opening } = group
            for (const node of [label, having, inline, muted]) find(node)
            for (const node of Object.values(opening?.cells ?? {})) find(node)
        }
        for (const { formula } of sort) find(formula)
        find(spec.detail?.label)
        find(spec.detail?.open)
    }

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

    /** The value of a column on one row. */
    column(plan: ColumnPlan, use: CurrencyUse = 'key'): SqlValue {
        const { id } = plan.column
        const known = this.#values.get(id)
        const outer = this.#level
        if (known) {
            this.#level = Math.max(outer, known.level)
            return known.value
        }
        this.#level = 0
        const value = this.#withLabel(
            plan,
            hasPath(plan) ? this.#pathColumn(plan) : this.#formula(plan, use)
        )
        const level = this.#level
        this.#level = Math.max(outer, level)
        if (hasPath(plan) || use === 'key') this.#values.set(id, { value, level })
        return value
    }

    #pathColumn(plan: ColumnPlan & { path: BoundPath }): SqlValue {
        const type = this.checker.pathColumn(plan)
        if (plan.totalHop < 0)
            return readPath(this.rows, plan.path, { type, addKey: this.addCurrency })
        // The checks take no total over a link of amounts with a currency field
        const code = type.type === 'money' ? { source: plan.path.source } : undefined
        return { ...type, fragment: this.linkTotal(plan).value, code }
    }

    #formula(plan: ColumnPlan, use: CurrencyUse): SqlValue {
        return evaluate(new ReportPlace(this, use), formulaOf(plan), formulaAt(plan))
    }

    /** A column can choose the field that shows its records. */
    #withLabel({ column }: ColumnPlan, value: SqlValue): SqlValue {
        const { labelField } = column
        const { label } = value
        return labelField && label ? { ...value, label: () => label(labelField) } : value
    }

    /** The value of a column that a formula reads. */
    readColumn(id: string, at: string, use: CurrencyUse): SqlValue {
        const plan = this.checker.columnPlan(id, at)
        if (hasPath(plan)) return this.column(plan)
        const known = this.#computed.get(id)
        if (known) {
            this.#level = Math.max(this.#level, known.level)
            return known.value
        }
        const outer = this.#level
        // A row that the filter leaves out computes nothing more
        this.#level = this.#filterLevel
        const value = this.column(plan, use)
        const level = this.#level + 1
        this.#level = Math.max(outer, level)
        const name = this.names.next('c')
        const { constant: _constant, ...shared } = value
        const computed = { ...shared, fragment: sql`${name}` }
        this.#steps.push({ name, level, fragment: value.fragment })
        this.#computed.set(id, { value: computed, level })
        return computed
    }

    /** The value of a column for a cell: the computed one when a formula reads it too. */
    cell(plan: ColumnPlan): SqlValue {
        const value = this.column(plan)
        return this.#computed.get(plan.column.id)?.value ?? value
    }

    formula(node: SpecNode, at: string): SqlValue {
        return evaluate(new ReportPlace(this, 'key'), node, at)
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
        const always = sql`1`
        const last = Math.max(0, ...this.#steps.map(step => step.level))
        for (let level = 1; level <= last; level += 1) {
            const name = this.names.next('s')
            const computed = this.#steps
                .filter(step => step.level === level)
                .map(step => sql`${step.fragment} AS ${step.name}`)
            const where = this.#filterLevel === level - 1 ? this.#filter : undefined
            steps.push({
                name,
                select: sql`SELECT *, ${sql.join(computed, ', ')} FROM ${from} WHERE ${where ?? always}`,
            })
            from = sql`${name}`
        }
        const where = this.#filterLevel === last ? this.#filter : undefined
        return {
            sources: this.sources(),
            steps,
            from,
            where: where ?? always,
        }
    }
}

/** An average of no rows is null, not 0. */
export const averageOf = (sum: Expression, count: Expression, scale: number) =>
    sql`(CASE WHEN ${count} > 0 THEN ${divide(sum, count, scale)} END)`

/** A row of the report: the filter (`read`), and the values of the detail rows (`key`). */
class ReportPlace extends RowPlace {
    constructor(
        readonly report: ReportRows,
        readonly use: CurrencyUse,
        isFilter = false
    ) {
        super(report, report.rows, report.plan.base, isFilter)
    }

    override column(id: string, at: string): SqlValue {
        return this.report.readColumn(id, at, this.use)
    }

    override path(path: readonly SpecHop[], at: string): SqlValue {
        const value = super.path(path, at)
        if (this.use === 'key' && value.code) this.report.addCurrency(value.code)
        return value
    }

    override record(): SqlValue {
        throw new NotBuilt('field of a group record')
    }

    /** On one row, a total is that of its one value. */
    override aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): SqlValue {
        const value = evaluate<SqlValue>(this, arg, `${at}.args.0`)
        const type = aggregateType(op, value.type, scale)
        const shared = { type, code: type === 'money' ? value.code : undefined }
        if (op === 'count' || op === 'countDistinct') {
            return { ...shared, fragment: sql`(${value.fragment} IS NOT NULL)` }
        }
        if (op === 'sum') return { ...shared, fragment: sql`coalesce(${value.fragment}, 0)` }
        if (op === 'avg') return { ...shared, fragment: round(value.fragment, scale) }
        return { ...shared, fragment: value.fragment }
    }
}
