import type { Expansion } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { Fills, hidesRows } from '@tinycld/core/server/internal/reports/engine/compile/fill'
import {
    addProbes,
    type LabelPlan,
    labelPlanOf,
    type ProbePlan,
    sortValues,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    currencyName,
    isSame,
    keyName,
    keysOf,
    levelNames,
    listOf,
    type RowKeys,
} from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    dayOfValue,
    numberOf,
} from '@tinycld/core/server/internal/reports/engine/compile/operators'
import {
    type PivotValue,
    pivotKeyOf,
} from '@tinycld/core/server/internal/reports/engine/compile/pivot'
import { readPath, SqlPlace } from '@tinycld/core/server/internal/reports/engine/compile/place'
import {
    aggregateSql,
    averageOf,
    countedValue,
    type Probe,
    type ReportRows,
    recordValue,
    runningNodes,
} from '@tinycld/core/server/internal/reports/engine/compile/report'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    Computed,
    ROW_ID,
    Select,
} from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    blankFor,
    type Code,
    cellSql,
    codeId,
    constantValue,
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { Days } from '@tinycld/core/server/internal/reports/engine/run/buckets'
import { orderOf, type SortKey } from '@tinycld/core/server/internal/reports/engine/run/paging'
import {
    alias,
    aliasText,
    type Expression,
    type Name,
    type Source,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { percent } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { hasPath } from '@tinycld/core/shared/internal/reports/definition/checker'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
import {
    Level as CheckedLevel,
    keyIndex,
    LevelContext,
    showsRollup,
} from '@tinycld/core/shared/internal/reports/definition/level'
import { bindPath, requireField } from '@tinycld/core/shared/internal/reports/definition/paths'
import {
    type ColumnPlan,
    type DrillPart,
    type DrillPlan,
    formulaAt,
    isGroupColumn,
    type Plan,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecHop, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    aggregateType,
    isFigure,
    pathValue,
    sumType,
    type Value,
} from '@tinycld/core/shared/internal/reports/definition/values'
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

// The rows above the detail rows: level 0 is the total of the report, level 1 the first group. A statement computes them in
// these steps, each of them one time:
//   1. the rows of the report with their keys, and the values that a total adds
//   2. for each level from the total down: its groups with their totals, and the groups that a `fill` adds
//   3. for each level from the last group up: the sums of the rows below it, its cells, its conditions and its order

type Plain = Exclude<Aggregate, 'avg'>

/** The cell of a column on the rows of one level, with the names of its parts. */
export interface LevelCell {
    readonly plan: ColumnPlan
    readonly value: string
    readonly code?: Code
    readonly codeName?: string
    readonly label?: LabelPlan
    readonly tone?: string
    /** The name of the mark for a cell that would add amounts of two currencies. */
    readonly mixed?: string
}

/** The names of the cell of one column of a pivot, and of its mark for amounts of two currencies. */
export interface PivotCell {
    readonly value: string
    readonly mixed?: string
}

/** What a run reads in the rows of one level. */
export interface LevelPlan {
    readonly order: readonly SortKey[]
    readonly cells: readonly LevelCell[]
    /** Those of the hidden columns that a layout reads after the statement. */
    readonly rest: readonly LevelCell[]
    /** One for each column of the pivot. */
    readonly pivot: readonly PivotCell[]
    readonly opening: readonly LevelCell[]
    /** Of the columns that open another report from this level. */
    readonly drills: readonly DrillCells[]
    readonly label?: LabelPlan
}

/** The values for the params of the report that a figure opens. */
export interface DrillValues {
    readonly parts: readonly DrillPart[]
    /** For each part. A copy of a param is not in the statement, and a value of one row has no value on a group. */
    readonly names: readonly (string | undefined)[]
}

export interface DrillCells {
    readonly plan: DrillPlan
    readonly own: DrillValues
    /** One for each column of the pivot. They are over those of the level. */
    readonly pivot: readonly DrillValues[]
}

/** The drills that the reader can open. */
export interface OpenDrills {
    readonly plans: readonly DrillPlan[]
    /** For each column of the pivot. */
    readonly days: readonly (Days | undefined)[]
}

/** `key`: the text of the formula that the percent is of. */
export interface WholePlan {
    readonly key: string
    readonly name: string
    /** The mark of a figure that an amount is missing in. */
    readonly mixed?: string
}

const NOTHING = sql`NULL`
const ALWAYS = sql`1`

/** The value that a level has no figure for. Its type and its currency stay. */
const blankOf = ({ type, code }: SqlValue): SqlValue => ({ type, code, fragment: NOTHING })

const isMoney = ({ type }: Value) => type === 'money'

export interface LevelsInput {
    /** Which groups are open. */
    readonly expansion: Expansion
    /** No row of the report gives a currency, so its totals and fills have those of the sources. */
    readonly isEmpty: boolean
    /** The columns of the pivot. */
    readonly pivot?: readonly PivotValue[]
    readonly drills?: OpenDrills
}

/** The levels of one statement. */
export class Levels {
    readonly plan: Plan
    readonly keys: RowKeys
    /** The rows of the report, with their keys and the values that a total adds. */
    readonly #base = new Select()
    readonly baseName: Name
    readonly #values = new Map<string, string>()
    readonly #records = new Map<number, RowSet>()
    readonly levels: readonly GroupLevel[]
    readonly fills: Fills
    /** On each row of the totals: the figures that a percent of the whole report on the detail rows reads. */
    readonly wholes: readonly WholePlan[]
    /** On each row of the totals. */
    readonly probes: readonly ProbePlan[]
    /** One value for all rows of the statement. */
    readonly #marks: Probe[] = []

    constructor(
        readonly rows: ReportRows,
        readonly input: LevelsInput
    ) {
        this.plan = rows.plan
        this.keys = keysOf(rows)
        this.baseName = rows.names.next('s')
        this.#base.add(ROW_ID, sql`${rows.rows.id([])}`)
        for (const [i, { fragment: key }] of this.keys.groups.entries()) {
            this.#base.add(keyName(i), key)
        }
        for (const [i, { fragment: code }] of this.keys.currencies.entries()) {
            this.#base.add(currencyName(i), code)
        }
        this.levels = Array.from(
            { length: this.plan.groups.length + 1 },
            (_, index) => new GroupLevel(this, index)
        )
        this.fills = new Fills(this)
        for (const level of this.levels) level.compile()
        const percents = runningNodes(this.plan).filter(({ node }) => node.op === 'percentOfTotal')
        this.wholes = percents.flatMap(({ node: { args = [] }, at }, i) => {
            const [arg] = args
            if (!arg) return []
            const name = `whole${i}`
            const top = this.level(0)
            const { sum, isMixed } = top.whole(name, arg, `${at}.args.0`)
            const mixed = isMixed && top.select.add(`${name}mix`, isMixed)
            return [{ key: JSON.stringify(arg), name: top.select.add(name, sum), mixed }]
        })
        const ofRows = rows.takeMarks().map(({ at, mark }, i) => {
            return { at, mark: this.level(0).totalOfMark(`probe${i}`, mark) }
        })
        this.probes = addProbes(this.level(0).select, [...rows.sealed, ...ofRows, ...this.#marks])
    }

    /** `mark` is one value for all rows of the statement. */
    addMark(at: string, mark: Expression) {
        this.#marks.push({ at, mark })
    }

    get currencies() {
        return this.keys.currencies.length
    }

    get currencyIds() {
        return this.keys.currencies.map(({ id }) => id)
    }

    level(index: number): GroupLevel {
        const level = this.levels[index]
        if (level) return level
        throw new Error(`the report has no level ${index}`)
    }

    /** The names of the keys of a level. */
    names(level: number) {
        return levelNames(level, this.currencies)
    }

    /** A value of each row that the totals of all levels read. */
    value(key: string, value: Expression): string {
        const known = this.#values.get(key)
        if (known) return known
        const name = this.#base.add(`val${this.#values.size}`, value)
        this.#values.set(key, name)
        return name
    }

    /** The rows that a column of the pivot totals. */
    pivotRows(index: number): RowsOfTotal {
        const { pivot } = this.plan
        const column = this.input.pivot?.[index]
        if (!pivot || !column) throw new Error(`the pivot has no column ${index}`)
        const { value, code } = pivotKeyOf(this.rows, pivot)
        const tests = [sql`${alias(this.value('pivot', value.fragment))} IS ${column.key}`]
        if (code) {
            const currency = alias(this.value('pivotcode', code))
            tests.push(sql`${currency} IS ${column.currency ?? null}`)
        }
        return { key: `pivot${index}`, test: sql.join(tests, ' AND ') }
    }

    /** The currency on the rows of a level: a key has the same name on each. */
    codeOf(code: Code | undefined): Code | undefined {
        if (!code || !('id' in code)) return code
        const i = this.keys.currencies.findIndex(currency => currency.id === code.id)
        return i < 0 ? code : { ...code, fragment: sql`${alias(currencyName(i))}` }
    }

    /** The key of a group on the rows of its level and of those below. */
    key(index: number): SqlValue {
        const key = this.keys.groups[index]
        if (!key) throw new Error(`the report has no group ${index}`)
        const { type, target, options, code } = key
        return {
            type,
            target,
            options,
            code: this.codeOf(code),
            fragment: sql`${alias(keyName(index))}`,
        }
    }

    /** The currency of the amounts of a report with no rows, or null. */
    emptyCurrency(index: number): string | null {
        const { of } = this.keys.currencies[index] ?? {}
        return (of && this.rows.facts.currencyOf(of)) || null
    }

    /**
     * The records of a group: only those that its rows name. With a `fill`, SQLite would count the steps that make that list
     * one more time in the size of the statement. Then the records have the bounds that all keys are inside, because a lookup
     * can read many rows for each record.
     */
    records(index: number): RowSet {
        const known = this.#records.get(index)
        if (known) return known
        const { target } = this.key(index)
        if (!target) throw new Error(`the group ${index} has no record`)
        const isFilled = this.fills.readsAll(index + 1)
        const parent = {
            name: this.level(index + 1).groupsName,
            ids: alias(keyName(index)),
            backField: 'id',
        }
        const rows = this.rows.addRows(target.key, isFilled ? undefined : parent)
        for (const bound of this.fills.keyBounds(index + 1)) rows.bound(bound)
        rows.id([])
        this.#records.set(index, rows)
        return rows
    }

    /** The steps of all levels. Take them after the last value is compiled. */
    finish(): { sources: Source[]; steps: Step[] } {
        const { sources, steps, from, where } = this.rows.finish()
        const base = sql`SELECT ${this.#base.list} FROM ${from} WHERE ${where}`
        steps.push({ name: this.baseName, select: base })
        const innermost = this.level(this.plan.groups.length)
        for (const level of this.levels) level.addUpFrom(innermost)
        steps.push(...this.levels.flatMap(level => level.groupSteps()))
        steps.push(...this.levels.toReversed().flatMap(level => level.cellSteps()))
        return { sources, steps }
    }
}

/** A total reads only the rows with this test. */
interface RowsOfTotal {
    readonly key: string
    readonly test: Expression
}

interface Total {
    readonly name: string
    readonly aggregate: Plain
    /** The name of the value on each row. */
    readonly of: string
    readonly only?: Expression
    /** The name of the parent whose rows count one time, on each row. */
    readonly parent?: string
    /** For a sum: each value is a whole number. */
    readonly isWhole?: boolean
}

/**
 * The total of a group is the total of the totals of the groups in it, with no change of the number. A sum of parts of a
 * number is not: each order of the rows rounds in its own way. A parent can have rows in two groups.
 */
function addsUp({ aggregate, parent, isWhole }: Total) {
    if (parent || aggregate === 'countDistinct') return false
    return aggregate !== 'sum' || isWhole
}

/** The total of no rows. */
const totalOfNone = ({ aggregate }: Total) =>
    aggregate === 'min' || aggregate === 'max' ? NOTHING : sql`0`

/** One level: how its groups are totalled, and what its rows show. */
export class GroupLevel {
    readonly plan: Plan
    /** The rows with the keys and the totals. */
    readonly groupsName: Name
    /** The rows with their conditions, their order and what the level above adds. */
    readonly name: Name
    /** The rows that show, with all that the result reads. */
    readonly shownName: Name
    readonly #checked: CheckedLevel
    readonly #computed: Computed
    readonly #before = new Select()
    readonly #totals = new Map<string, Total>()
    /** The groups whose records the rows of this level read. */
    readonly #records = new Set<number>()
    /** What the rows below give to a row of this level, by its name. */
    readonly #sums = new Map<string, Expression>()
    readonly #select = new Select()
    /** On the rows that are compiled now. */
    #marks: Probe[] = []
    #order: readonly SortKey[] = []
    #result?: LevelPlan
    /** The groups that this level adds up, with the name of each total there. Without them it reads the rows. */
    #parts?: { readonly from: Name; readonly names: ReadonlyMap<Total, string> }
    /** The groups of the rows, without those that a `fill` adds. */
    #ofRows?: Name

    constructor(
        readonly all: Levels,
        /** 0 for the total, 1 for the first group. */
        readonly index: number
    ) {
        const { names, checker } = all.rows
        this.plan = all.plan
        this.groupsName = names.next('s')
        this.name = names.next('s')
        this.shownName = names.next('s')
        this.#checked = new CheckedLevel(checker, index)
        const own = new Set(all.names(index).map(name => aliasText(alias(name))))
        this.#computed = new Computed(names, {
            set: this.groupsName,
            has: name => own.has(aliasText(name)),
        })
    }

    get computed(): Computed {
        return this.#computed
    }

    get result(): LevelPlan {
        if (this.#result) return this.#result
        throw new Error('the level is not compiled')
    }

    get names(): string[] {
        return this.#select.names
    }

    get select(): Select {
        return this.#select
    }

    readsOneRow(formula: SpecNode) {
        return this.#checked.readsOneRow(formula)
    }

    // The totals of the rows

    #total(
        key: string,
        aggregate: Plain,
        value: Expression,
        {
            parent,
            only,
            isWhole,
        }: { parent?: Expression; only?: RowsOfTotal; isWhole?: boolean } = {}
    ): Expression {
        const id = `${aggregate}:${only?.key ?? ''}:${key}`
        const known = this.#totals.get(id)
        if (known) return sql`${alias(known.name)}`
        const name = `tot${this.#totals.size}`
        this.#totals.set(id, {
            name,
            aggregate,
            of: this.all.value(key, value),
            only: only?.test,
            parent: parent && this.all.value(`parent:${key}`, parent),
            isWhole,
        })
        return sql`${alias(name)}`
    }

    /** One total that does not add up keeps the read of the rows, and then the others come with it at no cost. */
    addUpFrom(innermost: GroupLevel) {
        if (innermost === this || ![...this.#totals.values()].every(addsUp)) return
        const names = new Map<Total, string>()
        for (const [id, total] of this.#totals) {
            const known = innermost.#totals.get(id)
            const name = known?.name ?? `tot${innermost.#totals.size}`
            if (!known) innermost.#totals.set(id, { ...total, name })
            names.set(total, name)
        }
        innermost.#ofRows ??= this.all.fills.readsAll(innermost.index)
            ? this.all.rows.names.next('s')
            : innermost.groupsName
        this.#parts = { from: innermost.#ofRows, names }
    }

    /** True when the mark is true for one row of the group. */
    totalOfMark(key: string, mark: Expression, only?: RowsOfTotal): Expression {
        return this.#total(key, 'max', mark, { only })
    }

    /** The total of a value of each row of the group, or of those in `only`. */
    totalOf(
        key: string,
        aggregate: Aggregate,
        read: SqlValue,
        scale: number,
        only?: RowsOfTotal
    ): SqlValue {
        const value = countedValue(aggregate, read)
        const { fragment, isMixed: mark } = value
        const type = aggregateType(aggregate, value.type, scale)
        const code = type === 'money' ? this.all.codeOf(value.code) : undefined
        // An amount that is blank for its currencies is missing in the total
        const isMixed = mark && this.totalOfMark(`mark:${key}`, mark, only)
        const isWhole = value.type === 'money'
        if (aggregate !== 'avg') {
            const isCount = aggregate === 'count' || aggregate === 'countDistinct'
            const name = isCount ? `counted:${key}` : key
            return withBlank({
                type,
                code,
                isMixed,
                fragment: this.#total(name, aggregate, fragment, { only, isWhole }),
            })
        }
        return this.#computed.once(`avg:${scale}:${only?.key ?? ''}:${key}`, () => {
            const sum = this.#total(key, 'sum', fragment, { only, isWhole })
            const count = this.#total(key, 'count', fragment, { only })
            return withBlank({ type, code, isMixed, fragment: averageOf(sum, count, scale) })
        })
    }

    /** The sum over the detail rows of all groups that show, and its mark. */
    whole(name: string, arg: SpecNode, at: string): { sum: Expression; isMixed?: Expression } {
        const { rows } = this.all
        if (this.index === this.plan.groups.length) {
            const value = rows.formula(arg, at)
            const [key, blank] = [JSON.stringify(arg), blankFor(value)]
            return {
                sum: this.#total(key, 'sum', value.fragment, { isWhole: value.type === 'money' }),
                isMixed: blank && this.totalOfMark(`mark:${key}`, blank),
            }
        }
        const below = this.all.level(this.index + 1)
        const { sum, isMixed } = below.whole(name, arg, at)
        below.#before.add(name, sum)
        const total = sql`coalesce(${this.#sumBelow(`sum${name}`, sql`sum(${alias(name)})`)}, 0)`
        if (!isMixed) return { sum: total }
        const mixed = below.#before.add(`${name}mix`, isMixed)
        return { sum: total, isMixed: this.#sumBelow(`sum${mixed}`, sql`max(${alias(mixed)})`) }
    }

    /** The total over the rows at the end of a link. Two rows can have one parent, and its linked rows count one time. */
    #linkTotal(plan: ColumnPlan & { path: NonNullable<ColumnPlan['path']> }): SqlValue {
        const { rows } = this.all
        const { value, parent, sum, count } = rows.linkTotal(plan)
        const { type } = rows.checker.pathColumn(plan)
        const code = type === 'money' ? { source: plan.path.source } : undefined
        const { aggregate } = plan.column
        const once = {
            parent: plan.totalHop > 0 ? sql`${parent}` : undefined,
            isWhole: type === 'money' || aggregate === 'count' || aggregate === 'countDistinct',
        }
        const key = `link:${plan.column.id}`
        if (sum && count) {
            return this.#computed.once(`avg:${key}`, () => {
                const all = this.#total(`${key}:sum`, 'sum', sum, once)
                const number = this.#total(`${key}:count`, 'sum', count, { ...once, isWhole: true })
                return { type, code, fragment: averageOf(all, number, plan.scale) }
            })
        }
        const isExtreme = aggregate === 'min' || aggregate === 'max'
        const total = this.#total(key, isExtreme ? aggregate : 'sum', value, once)
        return { type, code, fragment: total }
    }

    // The cells

    /** The value of a column on the rows of this level. */
    cell(plan: ColumnPlan): SqlValue {
        return this.#computed.keep(`cell:${plan.column.id}`, () => this.#cell(plan))
    }

    #cell(plan: ColumnPlan): SqlValue {
        const { column, at, blankLevel } = plan
        if (this.index < blankLevel) return blankOf(this.#ownTotal(plan))
        if (column.rollup && showsRollup(this.plan, plan, this.index)) {
            return this.#formula(column.id, column.rollup, `${at}.rollup`)
        }
        return column.total === 'rows' ? this.#sumOfRows(plan) : this.#ownTotal(plan)
    }

    #formula(id: string, node: SpecNode, at: string): SqlValue {
        // It has no value on a group. Its type still tells what the cell is
        if (this.readsOneRow(node)) return this.#nothing(node, at)
        return this.#computed.once(id, () => this.evaluate(node, at))
    }

    /** A value of one row has a type and nothing more on a group. */
    #nothing(node: SpecNode, at: string): SqlValue {
        const { type } = evaluate(new LevelContext(this.#checked), node, at)
        return { type, fragment: NOTHING }
    }

    probe(at: string, mark: Expression) {
        this.#marks.push({ at, mark })
    }

    /** Gives the marks up to here to the totals, from the rows of a step that has them as columns. */
    #giveMarks(select: Select, rows: Name) {
        // A group under one that does not show is not there for the reader
        const tests = this.#isUnderShown()
        const where = tests.length > 0 ? sql`WHERE ${sql.join(tests, ' AND ')}` : sql``
        for (const { at, mark } of this.#marks) {
            const name = select.add(`mark${select.names.length}`, mark)
            this.all.addMark(at, sql`(SELECT max(${alias(name)}) FROM ${rows} ${where})`)
        }
        this.#marks = []
    }

    /** The field of the record of a group. A row has no one record of a group below its own. */
    record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        const { index, path: bound } = this.all.rows.checker.recordPath(group, path, at)
        if (index >= this.index) return { type: pathValue(bound).type, fragment: NOTHING }
        this.#records.add(index)
        return recordValue(readPath(this.all.records(index), bound), group, path)
    }

    /** The tests that each group above the row shows. */
    #isUnderShown(): Expression[] {
        const { all, index, plan } = this
        return all.levels.slice(1, index).flatMap(level => {
            if (!hidesRows(plan, level.index)) return []
            const names = all.names(level.index)
            const list = names.map(name => sql`${alias(name)} AS ${alias(`up${name}`)}`)
            const rows = sql`(SELECT ${sql.join(list, ', ')} FROM ${level.name} WHERE own)`
            return [
                sql`EXISTS (SELECT 1 FROM ${rows} WHERE ${isSame(names.map(name => [`up${name}`, name] as const))})`,
            ]
        })
    }

    /** A value of the rows that show, in their order. */
    running(op: string, arg: SpecNode, at: string, scale: number): SqlValue {
        const value = this.evaluate(arg, `${at}.args.0`)
        if (op === 'percentOfSection') return { type: 'percent', fragment: NOTHING }
        const [part, blank] = [numberOf(value), blankFor(value)]
        const { currencies } = this.all
        const parents = levelNames(Math.max(this.index - 1, 0), currencies)
        const within = (names: readonly string[]) =>
            names.length > 0 ? sql`PARTITION BY ${listOf(names)}` : sql``
        if (op === 'runningSum') {
            const order = this.#order.length > 0 ? sql`ORDER BY ${orderOf(this.#order)}` : sql``
            const over = sql`(${within(parents)} ${order} ROWS UNBOUNDED PRECEDING)`
            return {
                type: sumType([value]),
                code: value.code,
                isMixed: blank && sql`max(${blank}) OVER ${over}`,
                fragment: sql`sum(${part}) OVER ${over}`,
            }
        }
        const isOfParent = op === 'percentOfParent'
        const tests = isOfParent ? [] : this.#isUnderShown()
        const counted = (one: Expression) =>
            tests.length > 0 ? sql`CASE WHEN ${sql.join(tests, ' AND ')} THEN ${one} END` : one
        const over = sql`(${within(isOfParent ? parents : levelNames(0, currencies))})`
        const put = this.#computed.step()
        const isMixed = blank && put(sql`max(${counted(blank)}) OVER ${over}`)
        const whole = put(sql`sum(${counted(part)}) OVER ${over}`)
        return { type: 'percent', isMixed, fragment: percent(part, whole, scale) }
    }

    evaluate(node: SpecNode, at: string, isFilter = false): SqlValue {
        return withBlank(evaluate<SqlValue>(new LevelPlace(this, isFilter), node, at))
    }

    /** The cell from the rows of the group, not from the cells below it. */
    #ownTotal(plan: ColumnPlan): SqlValue {
        const { rows } = this.all
        const { column, nest, scale } = plan
        const { id, aggregate, formula } = column
        if (nest > 0) return { type: plan.path?.field.type ?? '', fragment: NOTHING }
        if (hasPath(plan) && plan.totalHop >= 0) return this.#linkTotal(plan)
        if (aggregate) return this.totalOf(`col:${id}`, aggregate, rows.cell(plan), scale)
        if (hasPath(plan) || isGroupColumn(this.plan, plan)) {
            const index = keyIndex(this.plan, plan, this.index)
            return index < 0 ? blankOf(this.#typeOf(plan)) : this.key(index)
        }
        if (!formula) throw new Error(`the column ${id} has no formula`)
        return this.#formula(id, formula, formulaAt(plan))
    }

    #typeOf(plan: ColumnPlan): SqlValue {
        const { checker } = this.all.rows
        const value = hasPath(plan) ? checker.pathColumn(plan) : checker.rowValue(plan, plan.at)
        return { type: value.type, fragment: NOTHING }
    }

    /** The key of a group at or above this level, with the label of its record. */
    key(index: number): SqlValue {
        const key = this.all.key(index)
        const { shown } = this.all.keys.groups[index] ?? {}
        // The rows of one key can show it in two ways: always the same one
        if (shown) return { ...key, shown: this.#total(`shown:${index}`, 'min', shown) }
        if (!key.target) return key
        const { labelField } = this.plan.groups[index]?.column.column ?? {}
        return { ...key, label: chosen => this.#recordLabel(index, labelField ?? chosen) }
    }

    #recordLabel(index: number, chosen: string | undefined): SqlValue {
        const { target } = this.all.key(index)
        if (!target) throw new Error('the group has no record')
        this.#records.add(index)
        const field = requireField(target, 'id', '')
        const path = { hops: [], field, source: target, target, endsAtLink: false }
        const label = readPath(this.all.records(index), path).label?.(chosen)
        if (label) return label
        throw new Error('a record has a label')
    }

    /** The cells of the rows below, added up. */
    #sumOfRows(plan: ColumnPlan): SqlValue {
        const { rows } = this.all
        const { id } = plan.column
        const isInnermost = this.index > 0 && this.index === this.plan.groups.length
        if (keyIndex(this.plan, plan, this.index) >= 0 || (isInnermost && plan.totalsRows)) {
            return this.#ownTotal(plan)
        }
        const added = rows.cell(plan)
        if (this.index === this.plan.groups.length) {
            return this.totalOf(`col:${id}`, 'sum', added, 0)
        }
        return this.#sumOfCells(added, (below, code) => below.export(plan, code))
    }

    /** `give` names the cell of each row below. */
    #sumOfCells(
        added: SqlValue,
        give: (below: GroupLevel, code: Code | undefined) => PivotCell
    ): SqlValue {
        const code = isMoney(added) ? this.all.codeOf(added.code) : undefined
        const { type } = added
        const isKnown = this.index > 0 || this.all.fills.hasCurrencies
        if (!isKnown) return { type, code, fragment: NOTHING }
        const { value, mixed } = give(this.all.level(this.index + 1), code)
        const sum = this.#sumBelow(`sum${value}`, sql`sum(${alias(value)})`)
        if (!mixed) return { type, code, fragment: sql`coalesce(${sum}, 0)` }
        const isMixed = this.#sumBelow(`sum${mixed}`, sql`max(${alias(mixed)})`)
        return {
            type,
            code,
            isMixed,
            fragment: sql`(CASE WHEN ${isMixed} THEN NULL ELSE coalesce(${sum}, 0) END)`,
        }
    }

    #sumBelow(name: string, sum: Expression): Expression {
        this.#sums.set(name, sum)
        return sql`${alias(name)}`
    }

    /**
     * Gives the cell of a column to the level above, which adds it in the currency `to`. A rollup can have a currency of its
     * own on each row.
     */
    export(plan: ColumnPlan, to: Code | undefined): PivotCell {
        return this.#give(String(this.plan.columns.indexOf(plan)), this.cell(plan), to)
    }

    #give(index: string, cell: SqlValue, to: Code | undefined): PivotCell {
        const { code, fragment } = cell
        const value = this.#before.add(`sub${index}`, fragment)
        let isMixed = cell.isMixed
        if (code && to && codeId(code) !== codeId(to)) {
            const [own, other] = [this.#codeText(code), this.#codeText(to)]
            const isOther = sql`(${fragment} IS NOT NULL AND ${own} <> ${other})`
            isMixed = isMixed ? sql`(${isMixed} OR ${isOther})` : isOther
        }
        return { value, mixed: isMixed && this.#before.add(`alien${index}`, isMixed) }
    }

    /** The cell of a column of the pivot: the total of its cell column over the rows with the value of the pivot column. */
    pivotCell(index: number): SqlValue {
        return this.#computed.keep(`pivot:${index}`, () => {
            const { cell } = this.plan.pivot ?? {}
            const { aggregate, id, total } = cell?.column ?? {}
            if (!cell || !aggregate) throw new Error('the cell of a pivot has a total')
            const read = this.all.rows.cell(cell)
            if (total === 'rows' && this.index < this.plan.groups.length) {
                return this.#sumOfCells(read, (below, code) =>
                    below.#give(`p${index}`, below.pivotCell(index), code)
                )
            }
            const only = this.all.pivotRows(index)
            return this.totalOf(`col:${id}`, aggregate, read, cell.scale, only)
        })
    }

    #codeText(code: Code): Expression {
        if ('id' in code) return code.fragment
        return sql`${this.all.rows.facts.currencyOf(code.source) || null}`
    }

    /** How many groups below show, when some of them can be hidden. */
    #kids(): Expression | undefined {
        const { index, plan } = this
        if (index === 0 || index === plan.groups.length || !hidesRows(plan, index + 1)) return
        return sql`coalesce(${this.#sumBelow('kids', sql`count(cnt)`)}, 0)`
    }

    // What the rows show

    /** `counts`: on which rows the condition is read. */
    #condition(
        node: SpecNode | undefined,
        at: string,
        counts?: Expression
    ): Expression | undefined {
        if (!node) return
        const { fragment, isUnset, isUnknown } = this.evaluate(node, at, true)
        if (isUnset) return ALWAYS
        if (isUnknown) this.probe(at, counts ? sql`(${counts} AND ${isUnknown})` : isUnknown)
        return sql`coalesce(${fragment}, 0)`
    }

    /** The row passes the conditions of its own group. */
    #isOwn(kids: Expression | undefined): Expression {
        const group = this.plan.groups[this.index - 1]
        if (!group) return ALWAYS
        const { having, hideEmpty, blank } = group.group
        const passes = kids ? sql`${kids} > 0` : ALWAYS
        // A skipped blank key is no group: it is there for the groups below it, and the `having` is not for it
        const key = alias(keyName(this.index - 1))
        const isGroup = blank === 'skip' ? sql`${key} IS NOT NULL` : undefined
        let isShown = this.#condition(having, `${group.at}.having`, isGroup) ?? ALWAYS
        if (hideEmpty) isShown = sql`(${isShown} AND ${passes})`
        return isGroup ? sql`(CASE WHEN ${isGroup} THEN ${isShown} ELSE ${passes} END)` : isShown
    }

    /** The value that names the group, when that is not its key. */
    #labelValue(): SqlValue | undefined {
        const plan = this.plan.groups[this.index - 1]
        if (!plan) return
        const { group, at } = plan
        const key = this.key(this.index - 1)
        if (!group.label) return key.target || key.shown ? key : undefined
        const labelAt = `${at}.label`
        if (this.readsOneRow(group.label)) return this.#nothing(group.label, labelAt)
        return this.evaluate(group.label, labelAt)
    }

    #orderKeys(label: SqlValue | undefined): SortKey[] {
        const keys: SortKey[] = []
        const add = (of: string, value: SqlValue, isDescending = false) => {
            for (const { part, fragment, kind } of sortValues(value)) {
                const name = this.#before.add(`order${keys.length}`, fragment)
                const column = sql`${alias(name)}`
                keys.push({ of: `${of}${part}`, name, column, isDescending, kind })
            }
        }
        const addSort = (of: string, value: SqlValue, at: string, isDescending: boolean) => {
            add(of, value, isDescending)
            const blank = blankFor(value)
            if (blank) this.probe(at, blank)
        }
        for (const { column, formula, at, isDescending } of this.plan.sort) {
            if (formula && !this.readsOneRow(formula)) {
                addSort(JSON.stringify(formula), this.evaluate(formula, at), at, isDescending)
            } else if (column && this.#hasOrder(column)) {
                addSort(column.column.id, this.cell(column), at, isDescending)
            }
        }
        if (this.index === 0) return keys
        const key = this.key(this.index - 1)
        if (label && key.target) add('label', label)
        add('key', { ...key, target: undefined })
        return keys
    }

    /** The values of one row have no order here. */
    #hasOrder(plan: ColumnPlan) {
        const { aggregate, rollup, total } = plan.column
        const isFigure = aggregate || rollup || total === 'rows' || !hasPath(plan)
        return Boolean(isFigure) || keyIndex(this.plan, plan, this.index) >= 0
    }

    #codeName(code: Code | undefined, name: string): string | undefined {
        if (!code || !('id' in code)) return
        const i = this.all.keys.currencies.findIndex(currency => currency.id === code.id)
        return i < 0 ? this.#select.add(name, code.fragment) : currencyName(i)
    }

    #levelCell(plan: ColumnPlan, value: SqlValue, name: string): LevelCell {
        const index = this.plan.columns.indexOf(plan)
        const { code } = value
        const blank = blankFor(value)
        return {
            plan,
            value: this.#select.add(`${name}${index}`, cellSql(value)),
            code,
            codeName: this.#codeName(code, `${name}code${index}`),
            label:
                value.target &&
                value.label &&
                labelPlanOf(this.#select, value, `${name}label${index}`),
            tone:
                plan.tone && name === 'cell'
                    ? this.#select.add(`tone${index}`, this.cell(plan.tone).fragment)
                    : undefined,
            mixed: blank && this.#select.add(`${name}other${index}`, blank),
        }
    }

    #shownCells(): LevelCell[] {
        if (this.index === 0 && this.plan.spec.noTotal) return []
        return this.plan.columns.flatMap(plan => {
            if (plan.column.hidden || !this.#hasCell(plan)) return []
            return [this.#levelCell(plan, this.cell(plan), 'cell')]
        })
    }

    #hasCell({ nest, toneOf, blankReadLevel, column }: ColumnPlan) {
        return nest === 0 && !toneOf && !column.writeIn && this.index >= blankReadLevel
    }

    /** The computed rows read the figures of the sections, and a percent of a section divides a figure of each row. */
    #restCells(): LevelCell[] {
        const { spec, percents, levelTypes, columns } = this.plan
        if (!spec.layout || this.index === 0) return []
        const divided = new Set([...percents.values()].map(({ of }) => of))
        return columns.flatMap(plan => {
            const { hidden, id } = plan.column
            const isRead = this.index === 1 ? isFigure(levelTypes.get(id) ?? '') : divided.has(plan)
            if (!hidden || !isRead || !this.#hasCell(plan)) return []
            return [this.#levelCell(plan, this.cell(plan), 'cell')]
        })
    }

    #pivotCells(): PivotCell[] {
        if (this.index === 0 && this.plan.spec.noTotal) return []
        return (this.all.input.pivot ?? []).map((_, i) => {
            const value = this.pivotCell(i)
            const blank = blankFor(value)
            return {
                value: this.#select.add(`pivot${i}`, value.fragment),
                mixed: blank && this.#select.add(`pivotother${i}`, blank),
            }
        })
    }

    #openingCells(): LevelCell[] {
        const { group, at } = this.plan.groups[this.index - 1] ?? {}
        return Object.entries(group?.opening?.cells ?? {}).flatMap(([id, node]) => {
            const plan = this.plan.byId.get(id)
            if (!plan) return []
            const cellAt = `${at}.opening.cells.${id}`
            const value = this.readsOneRow(node)
                ? this.#nothing(node, cellAt)
                : this.#computed.once(cellAt, () => this.evaluate(node, cellAt))
            return [this.#levelCell(plan, value, 'open')]
        })
    }

    #drillValues(parts: readonly DrillPart[], prefix: string, days?: Days): DrillValues {
        const place = new DrillPlace(this, days)
        const names = parts.map(({ formula, at, param }, i) => {
            if (!formula || this.readsOneRow(formula)) return undefined
            const value = withBlank(evaluate<SqlValue>(place, formula, at))
            // The param of a date takes the day that the clock of the reader shows
            const isInstant = value.type === 'datetime' && param.type !== 'choice'
            const part = isInstant ? dayOfValue(value, this.all.rows.facts) : cellSql(value)
            return this.#select.add(`${prefix}${i}`, part)
        })
        return { parts, names }
    }

    #drillCells(): DrillCells[] {
        const { plans, days } = this.all.input.drills ?? { plans: [], days: [] }
        return plans.flatMap((plan, i) => {
            const parts = plan.levels.get(this.index)
            if (!parts) return []
            const { pivotCells } = plan
            const pivot = (pivotCells.length > 0 ? days : []).map((one, j) =>
                // The column of a blank date is no period
                one
                    ? this.#drillValues(pivotCells, `drill${i}p${j}x`, one)
                    : { parts: pivotCells, names: [] }
            )
            return [{ plan, own: this.#drillValues(parts, `drill${i}x`), pivot }]
        })
    }

    /** Compiles all that the rows of the level show. */
    compile() {
        const { index, plan } = this
        const [before, select] = [this.#before, this.#select]
        const { group, at } = plan.groups[index - 1] ?? {}
        const kids = this.#kids()
        if (kids) before.add('kid', kids)
        before.add('own', this.#isOwn(kids))
        // A condition of the group is unknown also on a row that it hides
        this.#giveMarks(before, this.name)
        const label = this.#labelValue()
        const order = this.#orderKeys(label)
        this.#order = order
        this.#computed.gate(this.name, rows => sql`SELECT *, ${before.list} FROM ${rows}`)
        this.#computed.filter(sql`own`)

        const names = [...this.all.names(index), 'cnt', ...(kids ? ['kid'] : []), 'own']
        for (const name of [...names, ...order.map(key => key.name)]) {
            if (!select.names.includes(name)) select.add(name, sql`${alias(name)}`)
        }
        const inline = this.#condition(group?.inline, `${at}.inline`)
        if (inline) select.add('inl', inline)
        const muted = this.#condition(group?.muted, `${at}.muted`)
        if (muted) select.add('mut', muted)
        this.#result = {
            order,
            label: label && labelPlanOf(select, label, 'lab'),
            cells: this.#shownCells(),
            rest: this.#restCells(),
            pivot: this.#pivotCells(),
            opening: this.#openingCells(),
            drills: this.#drillCells(),
        }
        if (index > 0) this.#giveMarks(select, this.shownName)
        // The rows of the totals have the marks of the statement, so these are theirs already
        for (const { at: place, mark } of this.#marks) this.all.addMark(place, mark)
    }

    // The steps

    #keyList() {
        return this.all.names(this.index)
    }

    /** The groups of the rows, with their totals. */
    groupSteps(): Step[] {
        const { all, index } = this
        const keys = this.#keyList()
        const totals = [...this.#totals.values()]
        const steps: Step[] = []
        const parts = this.#parts
        let from = parts?.from ?? all.baseName
        const parents = [...new Set(totals.flatMap(({ parent }) => parent ?? []))]
        if (parents.length > 0) {
            from = all.rows.names.next('s')
            const first = parents.map(parent => {
                const within = listOf([...keys, parent])
                return sql`(row_number() OVER (PARTITION BY ${within} ORDER BY ${alias(ROW_ID)}) = 1) AS ${alias(`first${parent}`)}`
            })
            const select = sql`SELECT *, ${sql.join(first, ', ')} FROM ${all.baseName}`
            steps.push({ name: from, select })
        }
        const own = new Select()
        for (const key of keys) own.add(key, sql`${alias(key)}`)
        own.add('cnt', parts ? aggregateSql('sum', sql`cnt`) : sql`count(${alias(ROW_ID)})`)
        for (const total of totals) {
            const { name, aggregate, of, parent, only } = total
            const part = parts?.names.get(total)
            if (part) {
                const adds = aggregate === 'count' ? 'sum' : aggregate
                own.add(name, aggregateSql(adds, sql`${alias(part)}`))
                continue
            }
            const isRead = parent
                ? sql`${alias(parent)} IS NOT NULL AND ${alias(`first${parent}`)}`
                : only
            const each = isRead ? sql`CASE WHEN ${isRead} THEN ${alias(of)} END` : sql`${alias(of)}`
            own.add(name, aggregateSql(aggregate, each))
        }
        const grouped = keys.length > 0 ? sql`GROUP BY ${listOf(keys)}` : sql``
        let groups = sql`SELECT ${own.list} FROM ${from} ${grouped}`
        const ofRows = this.#ofRows
        if (ofRows && ofRows !== this.groupsName) {
            steps.push({ name: ofRows, select: groups })
            groups = sql`SELECT ${listOf(own.names)} FROM ${ofRows}`
        }

        const none = new Select()
        none.add('cnt', sql`0`)
        for (const total of totals) none.add(total.name, totalOfNone(total))
        if (index === 0 && all.input.isEmpty) {
            const codes = keys.map((name, i) => sql`${all.emptyCurrency(i)} AS ${alias(name)}`)
            const row = sql.join([...codes, none.list], ', ')
            const empty = sql`${groups} UNION ALL SELECT ${row}`
            return [...steps, { name: this.groupsName, select: empty }]
        }
        const filled = all.fills.keys(index)
        if (!filled) return [...steps, { name: this.groupsName, select: groups }]
        // The added groups have no totals. Those that the rows have too become one with them
        const added = [...keys, 'cnt', ...totals.map(({ name }) => name)].map(name =>
            keys.includes(name) ? sql`${alias(name)}` : sql`NULL`
        )
        const merged = new Select()
        for (const key of keys) merged.add(key, sql`${alias(key)}`)
        merged.add('cnt', sql`coalesce(max(cnt), 0)`)
        for (const total of totals) {
            const value = sql`max(${alias(total.name)})`
            merged.add(total.name, sql`coalesce(${value}, ${totalOfNone(total)})`)
        }
        const both = sql`${groups} UNION ALL SELECT ${sql.join(added, ', ')} FROM ${filled.name}`
        const select = sql`SELECT ${merged.list} FROM (${both}) ${grouped}`
        return [...steps, ...filled.steps, { name: this.groupsName, select }]
    }

    /** The rows of the level with their cells. The level below comes before. */
    cellSteps(): Step[] {
        const { all, index } = this
        const steps: Step[] = []
        let from = sql`${this.groupsName}`
        if (this.#sums.size > 0) {
            const keys = this.#keyList()
            const own = keys.map(key => sql`${alias(key)} AS ${alias(`below${key}`)}`)
            const sums = [...this.#sums].map(([name, sum]) => sql`${sum} AS ${alias(name)}`)
            const grouped = keys.length > 0 ? sql`GROUP BY ${listOf(keys)}` : sql``
            const name = all.rows.names.next('s')
            const select = sql`SELECT ${sql.join([...own, ...sums], ', ')} FROM ${all.level(index + 1).name} WHERE own ${grouped}`
            steps.push({ name, select })
            const on = isSame(keys.map(key => [`below${key}`, key] as const))
            from = sql`${from} LEFT JOIN ${name} ON ${on}`
        }
        for (const record of this.#records) {
            const rows = all.records(record)
            from = sql`${from} LEFT JOIN ${rows.name} ON ${rows.id([])} = ${alias(keyName(record))}`
        }
        const computed = this.#computed.steps(from)
        const select = sql`SELECT ${this.#select.list} FROM ${computed.from} WHERE ${computed.where}`
        return [...steps, ...computed.steps, { name: this.shownName, select }]
    }
}

/** A formula on the rows of one level. */
class LevelPlace extends SqlPlace {
    override readonly isGrouped = true

    constructor(
        readonly level: GroupLevel,
        override readonly isFilter: boolean
    ) {
        super(level.all.rows)
    }

    override get computed(): Computed {
        return this.level.computed
    }

    override probe(at: string, mark: Expression): boolean {
        this.level.probe(at, mark)
        return true
    }

    column(id: string, at: string): SqlValue {
        return this.level.cell(this.checker.columnPlan(id, at))
    }

    /** A group has many rows, so it has no value of one row. */
    path(path: readonly SpecHop[], at: string): SqlValue {
        const { plan } = this.checker
        return { ...pathValue(bindPath(plan, plan.base, path, at)), fragment: NOTHING }
    }

    override aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): SqlValue {
        const value = this.level.all.rows.formula(arg, `${at}.args.0`)
        return this.level.totalOf(JSON.stringify(arg), op, value, scale)
    }

    override record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        return this.level.record(group, path, at)
    }

    override running(op: string, arg: SpecNode, at: string, scale: number): SqlValue {
        return this.level.running(op, arg, at, scale)
    }
}

/** A value for the report that a figure of the level opens. `days`: those of the column of the pivot. */
class DrillPlace extends LevelPlace {
    constructor(
        level: GroupLevel,
        readonly days: Days | undefined
    ) {
        super(level, false)
    }

    override groupKey(id: string): SqlValue {
        const index = this.checker.groupIndex(id)
        const { group, column } = this.checker.plan.groups[index] ?? {}
        if (!column) throw new Error(`the report has no group ${id}`)
        return group?.bucket ? { ...this.level.key(index), type: 'text' } : this.level.cell(column)
    }

    override pivotBound(bound: NonNullable<SpecNode['pivotBound']>): SqlValue {
        if (!this.days) throw new Error('the value has no column of a pivot')
        return constantValue({ type: 'date' }, this.days[bound])
    }
}
