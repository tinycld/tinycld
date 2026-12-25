import type { Expansion } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { Fills } from '@tinycld/core/server/internal/reports/engine/compile/fill'
import {
    type LabelPlan,
    labelPlanOf,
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
import { readPath, SqlPlace } from '@tinycld/core/server/internal/reports/engine/compile/place'
import {
    aggregateSql,
    averageOf,
    type ReportRows,
} from '@tinycld/core/server/internal/reports/engine/compile/report'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    Computed,
    ROW_ID,
    Select,
} from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    type Code,
    codeId,
    NotBuilt,
    type SqlValue,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SortKey } from '@tinycld/core/server/internal/reports/engine/run/paging'
import {
    alias,
    type Expression,
    type Name,
    type Source,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { hasPath } from '@tinycld/core/shared/internal/reports/definition/checker'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
import {
    Level as CheckedLevel,
    keyIndex,
    showsRollup,
} from '@tinycld/core/shared/internal/reports/definition/level'
import { bindPath, requireField } from '@tinycld/core/shared/internal/reports/definition/paths'
import {
    type ColumnPlan,
    formulaAt,
    isGroupColumn,
    type Plan,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecHop, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    aggregateType,
    pathValue,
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

/** What a run reads in the rows of one level. */
export interface LevelPlan {
    readonly order: readonly SortKey[]
    readonly cells: readonly LevelCell[]
    readonly opening: readonly LevelCell[]
    readonly label?: LabelPlan
}

const NOTHING = sql`NULL`
const ALWAYS = sql`1`

/** The value that a level has no figure for. Its type and its currency stay. */
const blankOf = ({ type, code }: SqlValue): SqlValue => ({ type, code, fragment: NOTHING })

const isMoney = ({ type }: Value) => type === 'money'

/** Rows of the level below can be missing, so the level above counts those that show. */
const hidesRows = ({ groups }: Plan, level: number) => {
    const { having, blank, hideEmpty } = groups[level - 1]?.group ?? {}
    return Boolean(having || blank === 'skip' || hideEmpty)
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

    constructor(
        readonly rows: ReportRows,
        readonly input: {
            /** Which groups are open. */
            readonly expansion: Expansion
            /** No row of the report gives a currency, so its totals and fills have those of the sources. */
            readonly isEmpty: boolean
        }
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

    /** The records of a group: only those that its rows name. */
    records(index: number): RowSet {
        const known = this.#records.get(index)
        if (known) return known
        const { target } = this.key(index)
        if (!target) throw new Error(`the group ${index} has no record`)
        const rows = this.rows.addRows(target.key, {
            name: this.level(index + 1).groupsName,
            ids: alias(keyName(index)),
            backField: 'id',
        })
        this.#records.set(index, rows)
        return rows
    }

    /** The steps of all levels. Take them after the last value is compiled. */
    finish(): { sources: Source[]; steps: Step[] } {
        const { sources, steps, from, where } = this.rows.finish()
        const base = sql`SELECT ${this.#base.list} FROM ${from} WHERE ${where}`
        steps.push({ name: this.baseName, select: base })
        steps.push(...this.levels.flatMap(level => level.groupSteps()))
        steps.push(...this.levels.toReversed().flatMap(level => level.cellSteps()))
        return { sources, steps }
    }
}

interface Total {
    readonly name: string
    readonly aggregate: Plain
    /** The name of the value on each row. */
    readonly of: string
    /** The name of the parent whose rows count one time, on each row. */
    readonly parent?: string
}

/** The total of no rows. */
const totalOfNone = ({ aggregate }: Total) =>
    aggregate === 'min' || aggregate === 'max' ? NOTHING : sql`0`

/** One level: how its groups are totalled, and what its rows show. */
export class GroupLevel {
    readonly plan: Plan
    /** The rows with the keys and the totals. */
    readonly groupsName: Name
    /** The rows with all that the result and the level above read. */
    readonly name: Name
    readonly #checked: CheckedLevel
    readonly #computed: Computed
    readonly #totals = new Map<string, Total>()
    /** The groups whose records the rows of this level read. */
    readonly #records = new Set<number>()
    /** What the rows below give to a row of this level, by its name. */
    readonly #sums = new Map<string, Expression>()
    readonly #select = new Select()
    #result?: LevelPlan

    constructor(
        readonly all: Levels,
        /** 0 for the total, 1 for the first group. */
        readonly index: number
    ) {
        const { names, checker } = all.rows
        this.plan = all.plan
        this.groupsName = names.next('s')
        this.name = names.next('s')
        this.#checked = new CheckedLevel(checker, index)
        this.#computed = new Computed(names)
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

    #total(key: string, aggregate: Plain, value: Expression, parent?: Expression): Expression {
        const id = `${aggregate}:${key}`
        const known = this.#totals.get(id)
        if (known) return sql`${alias(known.name)}`
        const name = `tot${this.#totals.size}`
        this.#totals.set(id, {
            name,
            aggregate,
            of: this.all.value(key, value),
            parent: parent && this.all.value(`parent:${key}`, parent),
        })
        return sql`${alias(name)}`
    }

    /** The total of a value of each row of the group. */
    totalOf(key: string, aggregate: Aggregate, value: SqlValue, scale: number): SqlValue {
        const { fragment } = value
        const type = aggregateType(aggregate, value.type, scale)
        const code = type === 'money' ? this.all.codeOf(value.code) : undefined
        if (aggregate !== 'avg') {
            return { type, code, fragment: this.#total(key, aggregate, fragment) }
        }
        return this.#computed.once(`avg:${scale}:${key}`, () => {
            const sum = this.#total(key, 'sum', fragment)
            const count = this.#total(key, 'count', fragment)
            return { type, code, fragment: averageOf(sum, count, scale) }
        })
    }

    /** The total over the rows at the end of a link. Two rows can have one parent, and its linked rows count one time. */
    #linkTotal(plan: ColumnPlan & { path: NonNullable<ColumnPlan['path']> }): SqlValue {
        const { rows } = this.all
        const { value, parent, sum, count } = rows.linkTotal(plan)
        const { type } = rows.checker.pathColumn(plan)
        const code = type === 'money' ? { source: plan.path.source } : undefined
        const once = plan.totalHop > 0 ? sql`${parent}` : undefined
        const key = `link:${plan.column.id}`
        if (sum && count) {
            return this.#computed.once(`avg:${key}`, () => {
                const all = this.#total(`${key}:sum`, 'sum', sum, once)
                const number = this.#total(`${key}:count`, 'sum', count, once)
                return { type, code, fragment: averageOf(all, number, plan.scale) }
            })
        }
        const { aggregate } = plan.column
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
        if (this.readsOneRow(node)) {
            const { type } = this.evaluate(node, at)
            return { type, fragment: NOTHING }
        }
        return this.#computed.once(id, () => this.evaluate(node, at))
    }

    evaluate(node: SpecNode, at: string, isFilter = false): SqlValue {
        return evaluate<SqlValue>(new LevelPlace(this, isFilter), node, at)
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
        const code = isMoney(added) ? this.all.codeOf(added.code) : undefined
        const { type } = added
        const isKnown = this.index > 0 || this.all.fills.hasCurrencies
        if (!isKnown) return { type, code, fragment: NOTHING }
        const { value, mixed } = this.all.level(this.index + 1).export(plan, code)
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
    export(plan: ColumnPlan, to: Code | undefined): { value: string; mixed?: string } {
        const index = this.plan.columns.indexOf(plan)
        const cell = this.cell(plan)
        const { code, fragment } = cell
        const value = this.#select.add(`cell${index}`, fragment)
        let isMixed = cell.isMixed
        if (code && to && codeId(code) !== codeId(to)) {
            const [own, other] = [this.#codeText(code), this.#codeText(to)]
            const isOther = sql`(${fragment} IS NOT NULL AND ${own} <> ${other})`
            isMixed = isMixed ? sql`(${isMixed} OR ${isOther})` : isOther
        }
        return { value, mixed: isMixed && this.#select.add(`alien${index}`, isMixed) }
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

    #condition(node: SpecNode | undefined, at: string): Expression | undefined {
        if (!node) return
        const { fragment, isUnset } = this.evaluate(node, at, true)
        return isUnset ? ALWAYS : sql`coalesce(${fragment}, 0)`
    }

    /** The row passes the conditions of its own group. */
    #isOwn(kids: Expression | undefined): Expression {
        const group = this.plan.groups[this.index - 1]
        if (!group) return ALWAYS
        const { having, hideEmpty, blank } = group.group
        const passes = kids ? sql`${kids} > 0` : ALWAYS
        let isShown = this.#condition(having, `${group.at}.having`) ?? ALWAYS
        if (hideEmpty) isShown = sql`(${isShown} AND ${passes})`
        if (blank !== 'skip') return isShown
        // The blank key is no group: it is there for the groups below it, and the `having` is not for it
        return sql`(CASE WHEN ${alias(keyName(this.index - 1))} IS NULL THEN ${passes} ELSE ${isShown} END)`
    }

    /** The value that names the group, when that is not its key. */
    #labelValue(): SqlValue | undefined {
        const plan = this.plan.groups[this.index - 1]
        if (!plan) return
        const { group, at } = plan
        const key = this.key(this.index - 1)
        if (!group.label) return key.target && key
        const value = this.evaluate(group.label, `${at}.label`)
        return this.readsOneRow(group.label) ? blankOf(value) : value
    }

    #order(label: SqlValue | undefined): SortKey[] {
        const keys: SortKey[] = []
        const add = (of: string, value: SqlValue, isDescending = false) => {
            for (const { part, fragment, kind } of sortValues(value)) {
                const name = this.#select.add(`order${keys.length}`, fragment)
                const column = sql`${alias(name)}`
                keys.push({ of: `${of}${part}`, name, column, isDescending, kind })
            }
        }
        for (const { column, formula, at, isDescending } of this.plan.sort) {
            if (formula && !this.readsOneRow(formula)) {
                add(JSON.stringify(formula), this.evaluate(formula, at), isDescending)
            } else if (column && this.#hasOrder(column)) {
                add(column.column.id, this.cell(column), isDescending)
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
        const { code, isMixed } = value
        return {
            plan,
            value: this.#select.add(`${name}${index}`, value.fragment),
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
            mixed: isMixed && this.#select.add(`${name}other${index}`, isMixed),
        }
    }

    #shownCells(): LevelCell[] {
        if (this.index === 0 && this.plan.spec.noTotal) return []
        return this.plan.columns.flatMap(plan => {
            const { writeIn, hidden } = plan.column
            const isLeftOut = plan.nest > 0 || plan.toneOf || writeIn || hidden
            if (isLeftOut || this.index < plan.blankReadLevel) return []
            return [this.#levelCell(plan, this.cell(plan), 'cell')]
        })
    }

    #openingCells(): LevelCell[] {
        const { group, at } = this.plan.groups[this.index - 1] ?? {}
        return Object.entries(group?.opening?.cells ?? {}).flatMap(([id, node]) => {
            const plan = this.plan.byId.get(id)
            if (!plan) return []
            const value = this.evaluate(node, `${at}.opening.cells.${id}`)
            const shown = this.readsOneRow(node) ? { ...value, fragment: NOTHING } : value
            return [this.#levelCell(plan, shown, 'open')]
        })
    }

    /** Compiles all that the rows of the level show. */
    compile() {
        const { index, plan } = this
        const select = this.#select
        const { group, at } = plan.groups[index - 1] ?? {}
        for (const name of [...this.all.names(index), 'cnt']) select.add(name, sql`${alias(name)}`)
        const kids = this.#kids()
        if (kids) select.add('kid', kids)
        select.add('own', this.#isOwn(kids))
        const inline = this.#condition(group?.inline, `${at}.inline`)
        if (inline) select.add('inl', inline)
        const muted = this.#condition(group?.muted, `${at}.muted`)
        if (muted) select.add('mut', muted)
        const label = this.#labelValue()
        this.#result = {
            order: this.#order(label),
            label: label && labelPlanOf(select, label, 'lab'),
            cells: this.#shownCells(),
            opening: this.#openingCells(),
        }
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
        let from = all.baseName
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
        own.add('cnt', sql`count(${alias(ROW_ID)})`)
        for (const { name, aggregate, of, parent } of totals) {
            const each = parent
                ? sql`CASE WHEN ${alias(parent)} IS NOT NULL AND ${alias(`first${parent}`)} THEN ${alias(of)} END`
                : sql`${alias(of)}`
            own.add(name, aggregateSql(aggregate, each))
        }
        const grouped = keys.length > 0 ? sql`GROUP BY ${listOf(keys)}` : sql``
        const groups = sql`SELECT ${own.list} FROM ${from} ${grouped}`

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
            const { name, parentId } = all.records(record)
            from = sql`${from} LEFT JOIN ${name} ON ${parentId ?? null} = ${alias(keyName(record))}`
        }
        const computed = this.#computed.steps(from)
        const select = sql`SELECT ${this.#select.list} FROM ${computed.from}`
        return [...steps, ...computed.steps, { name: this.name, select }]
    }
}

/** A formula on the rows of one level. */
class LevelPlace extends SqlPlace {
    override readonly isGrouped = true

    constructor(
        readonly level: GroupLevel,
        override readonly isFilter: boolean
    ) {
        super(level.all.rows.checker, level.all.rows.facts)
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

    override record(): SqlValue {
        throw new NotBuilt('field of a group record')
    }
}
