import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import {
    type Checker,
    DetailContext,
    enter,
    formulaOf,
    hasPath,
    type OpenColumns,
    RowContext,
    runningValue,
    totalArgument,
} from './checker'
import { evaluate, isAggregate } from './context'
import { amountCurrency, combine } from './currency'
import { bindPath } from './paths'
import { type ColumnPlan, formulaAt, type Plan } from './plan'
import { Refused } from './problems'
import type { SpecHop, SpecNode } from './schema'
import {
    aggregateType,
    checkAggregate,
    isFigure,
    pathValue,
    type Value,
    withCurrency,
} from './values'

// The rows above the detail rows: level 0 is the total of the report, level 1 the first group.

/** The place of the column among the groups at or above a level, or -1. A bucket is not the value of the column. */
export const keyIndex = ({ groups }: Plan, column: ColumnPlan, level: number) =>
    groups.findIndex((group, i) => i < level && group.column === column && !group.group.bucket)

export const isGroupColumn = ({ groups }: Plan, column: ColumnPlan) =>
    groups.some(group => group.column === column)

/** The cell of the column on this level is its rollup. */
export const showsRollup = ({ groups }: Plan, { column }: ColumnPlan, level: number) =>
    column.rollup !== undefined && (column.total !== 'rows' || level === groups.length)

/** The cell of the column on a group is a figure over the rows of the group. */
export function totalsRows(plan: Plan, column: ColumnPlan): boolean {
    const seen = new Set<string>()
    const inColumn = (read: ColumnPlan): boolean => {
        if (read.column.aggregate) return true
        if (seen.has(read.column.id)) return false
        seen.add(read.column.id)
        return read.column.formula !== undefined && inFormula(read.column.formula)
    }
    const inFormula = (node: SpecNode): boolean => {
        // A lookup reads the rows of another source: one value for each row, not a total of these rows
        if (node.op === 'lookup') return false
        if (isAggregate(node)) return true
        const read = node.col ? plan.byId.get(node.col) : undefined
        if (read && (read.column.total === 'rows' || inColumn(read))) return true
        return (node.args ?? []).some(inFormula)
    }
    return inColumn(column)
}

/**
 * The value of the column on one row that a total of the rows adds. It is checked on each level, so a column that has no sum
 * is refused also where its cell is not a sum.
 */
export function addedCell(checker: Checker, { column, nest, at }: ColumnPlan): Value {
    const totalAt = `${at}.total`
    if (nest > 0) {
        throw new Refused(totalAt, 'child rows are not totalled; add the link as a total instead')
    }
    const value = new DetailContext(checker).column(column.id, at)
    if (value.isRunning) {
        throw new Refused(totalAt, 'a running value or a percent is not added up')
    }
    if (!isFigure(value.type)) {
        throw new Refused(totalAt, 'only a number or an amount column adds the rows shown')
    }
    return value
}

/** A formula in the cell of a column has the type and the currency of the column. `what` is "a rollup". */
export function checkInColumn(
    checker: Checker,
    { column, at: columnAt }: ColumnPlan,
    value: Value,
    at: string,
    what: string
) {
    const own = new DetailContext(checker).column(column.id, columnAt)
    if (value.type !== '' && own.type !== '' && value.type !== own.type) {
        throw new Refused(at, `${what} shows in its column: it must be ${own.type}`)
    }
    if (value.type !== 'money') return
    try {
        combine([own.currency, value.currency], at)
    } catch (error) {
        if (!(error instanceof Refused)) throw error
        throw new Refused(at, `${what}'s amount is in another currency than its column's`)
    }
}

/** The values of the columns on one level. Many formulas read one column, so each is checked one time. */
export class Level {
    readonly #cells = new Map<string, Value>()

    constructor(
        readonly checker: Checker,
        /** From 1 for the first group. 0 is the total of the report. */
        readonly index: number
    ) {}

    cell(id: string, at: string, open: OpenColumns): Value {
        const column = this.checker.columnPlan(id, at)
        const value = this.#cells.get(id) ?? this.#check(column, at, open)
        this.#cells.set(id, value)
        return value
    }

    #check(bound: ColumnPlan, at: string, open: OpenColumns): Value {
        const { plan } = this.checker
        const { column } = bound
        if (this.index < bound.blankLevel) return this.#total(bound, at, open)
        if (column.rollup && showsRollup(plan, bound, this.index)) {
            return this.#rollup(bound, column.rollup, open)
        }
        if (column.total === 'rows') return this.#sumOfRows(bound, open)
        return this.#total(bound, at, open)
    }

    #rollup(bound: ColumnPlan, rollup: SpecNode, open: OpenColumns): Value {
        const at = `${bound.at}.rollup`
        return enter(open, bound.column.id, at, () => {
            const value = evaluate(new LevelContext(this, { open }), rollup, at)
            checkInColumn(this.checker, bound, value, at, 'a rollup')
            return this.#ownValue(value, rollup)
        })
    }

    /** A formula of the values of one row has no value here, so it has no currency. */
    #ownValue(value: Value, formula: SpecNode): Value {
        return this.readsOneRow(formula) ? { ...value, currency: undefined } : value
    }

    #sumOfRows(bound: ColumnPlan, open: OpenColumns): Value {
        const { checker, index } = this
        const { plan } = checker
        const at = `${bound.at}.total`
        const added = addedCell(checker, bound)
        const isInnermost = index >= 1 && index === plan.groups.length
        if (keyIndex(plan, bound, index) >= 0 || (isInnermost && totalsRows(plan, bound))) {
            return this.#total(bound, bound.at, open)
        }
        return withCurrency({ type: added.type }, checker.totalCurrency(added, at))
    }

    /** The cell from the rows of the group, not from the cells below it. */
    #total(bound: ColumnPlan, at: string, open: OpenColumns): Value {
        const { checker } = this
        const { column, nest, path, scale } = bound
        if (nest > 0 && path) return pathValue(path)
        if (hasPath(bound)) {
            const value = checker.pathColumn(bound)
            if (!column.aggregate || bound.totalHop >= 0) return value
            const type = aggregateType(column.aggregate, value.type, scale)
            return withCurrency({ type }, value.currency)
        }
        if (!column.aggregate && isGroupColumn(checker.plan, bound)) {
            return this.#groupKey(bound, at)
        }
        return enter(open, column.id, at, () => {
            const formula = formulaOf(bound)
            const formulaPath = formulaAt(bound)
            if (!column.aggregate) {
                const value = evaluate(new LevelContext(this, { open }), formula, formulaPath)
                return this.#ownValue(value, formula)
            }
            const row = evaluate(new DetailContext(checker, open, true), formula, formulaPath)
            checkAggregate(column.aggregate, row.type, scale, `${bound.at}.aggregate`)
            const type = aggregateType(column.aggregate, row.type, scale)
            return withCurrency({ type }, checker.totalCurrency(row, formulaPath))
        })
    }

    #groupKey(bound: ColumnPlan, at: string): Value {
        const value = this.checker.rowValue(bound, at)
        const currency = this.checker.keyed(value.currency)
        if (currency?.kind !== 'read') return { ...value, currency }
        throw new Refused(
            at,
            "this amount's currency is read per row, and the group has no currency key to group it by"
        )
    }

    /** The formula reads a value of one row, so it has no value on a group. */
    readsOneRow(formula: SpecNode): boolean {
        const { index, checker } = this
        const { plan } = checker
        const seen = new Set<string>()

        const inColumn = (id: string): boolean => {
            const bound = plan.byId.get(id)
            if (!bound || seen.has(id)) return false
            const { column, path, blankLevel, totalHop } = bound
            if (index < blankLevel) return true
            let read = column.formula
            if (showsRollup(plan, bound, index)) read = column.rollup
            else if (column.aggregate || column.total === 'rows') return false
            else if (keyIndex(plan, bound, index) >= 0) return false
            else if (path) return totalHop < 0
            else if (isGroupColumn(plan, bound)) return true
            if (!read) return false
            seen.add(id)
            const found = inNode(read, false)
            seen.delete(id)
            return found
        }
        const inLookup = (node: SpecNode): boolean => {
            if (node.col) return inColumn(node.col)
            if (node.record) return isBelow(node.record)
            if (node.outer) return true
            const parts = [...(node.args ?? []), node.where, plan.lookups.get(node)]
            return parts.some(part => part !== undefined && inLookup(part))
        }
        const isBelow = (group: string) => index < checker.groupIndex(group) + 1
        const inNode = (node: SpecNode, isInTotal: boolean): boolean => {
            // A total reads each row, so what is in it has a value on a group
            if (isInTotal) return false
            if (node.op === 'lookup') return inLookup(node)
            if (node.record) return isBelow(node.record)
            if (node.path) return true
            if (node.col) return inColumn(node.col)
            const inside = isAggregate(node)
            return (node.args ?? []).some(arg => inNode(arg, inside))
        }
        return inNode(formula, false)
    }
}

/** A formula on the rows of one level. */
export class LevelContext extends RowContext {
    override readonly isGrouped = true
    readonly level: Level
    /** The formula is a value of a drill, which can read the keys of the groups and the days of a pivot column. */
    readonly #isDrill: boolean
    readonly #isPivotCell: boolean

    constructor(
        level: Level,
        options: { open?: OpenColumns; isDrill?: boolean; isPivotCell?: boolean } = {}
    ) {
        super(level.checker, options.open)
        this.level = level
        this.#isDrill = options.isDrill === true
        this.#isPivotCell = options.isPivotCell === true
    }

    column(id: string, at: string): Value {
        return this.level.cell(id, at, this.open)
    }

    path(path: readonly SpecHop[], at: string): Value {
        const { plan } = this.checker
        const bound = bindPath(plan, plan.base, path, at)
        return pathValue(bound, amountCurrency(bound, 'key'))
    }

    override record(group: string, path: readonly SpecHop[], at: string): Value {
        return this.checker.record(group, path, at).value
    }

    aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): Value {
        const row = totalArgument(this, op, arg, scale, at)
        const currency = this.checker.totalCurrency(row, `${at}.args.0`)
        return withCurrency({ type: aggregateType(op, row.type, scale) }, currency)
    }

    running(op: string, arg: SpecNode, at: string): Value {
        return runningValue(op, evaluate(this, arg, `${at}.args.0`), at)
    }

    override groupKey(id: string, at: string): Value {
        if (!this.#isDrill) return super.groupKey(id, at)
        const index = this.checker.groupIndex(id)
        const group = this.checker.plan.groups[index]
        if (!group || index >= this.level.index) {
            throw new Refused(at, `groupKey ${id} is not a group at or above this level`)
        }
        if (group.group.bucket) return { type: 'text' }
        return this.column(group.column.column.id, at)
    }

    override pivotBound(at: string): Value {
        return this.#isPivotCell ? { type: 'date' } : super.pivotBound(at)
    }
}

/**
 * The first part of a formula that reads the record of a group below the level: its path and the id of the group. A row of
 * the level has many such records.
 */
export function recordBelow(
    { checker, index }: Level,
    formula: SpecNode,
    formulaPath: string
): { at: string; group: string } | undefined {
    const seen = new Set<string>()
    const find = (node: SpecNode, at: string): { at: string; group: string } | undefined => {
        if (node.record) {
            const isBelow = checker.groupIndex(node.record) >= index
            return isBelow ? { at, group: node.record } : undefined
        }
        if (node.col) {
            const column = checker.plan.byId.get(node.col)?.column
            if (!column?.formula || column.aggregate || seen.has(node.col)) return
            seen.add(node.col)
            const inner = find(column.formula, at)
            return inner && { at, group: inner.group }
        }
        const read = checker.plan.lookups.get(node)
        const inRead = read && find(read, `${at}.value`)
        if (inRead) return inRead
        const inWhere = node.where && find(node.where, `${at}.where`)
        if (inWhere) return inWhere
        if (isAggregate(node)) return
        for (const [i, arg] of (node.args ?? []).entries()) {
            const found = find(arg, `${at}.args.${i}`)
            if (found) return found
        }
    }
    return find(formula, formulaPath)
}
