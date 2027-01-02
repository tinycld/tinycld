import type { Expansion } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import type { ProbePlan } from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    currencyName,
    keyName,
    listOf,
} from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    type GroupLevel,
    type LevelPlan,
    Levels,
    type LevelsInput,
    type WholePlan,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import type { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import type { GroupCursor } from '@tinycld/core/server/internal/reports/engine/run/group-cursor'
import {
    type KeyValue,
    orderOf,
    rowsAfter,
    type SortKey,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import {
    alias,
    type Expression,
    type Name,
    type Statement,
    type Step,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { sectionValue } from '@tinycld/core/shared/internal/reports/definition/bind-layout'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

// One page of the rows above the detail rows, in the order of the report, and the totals.

/** The names of what a row of the page tells of its place. */
export const LEVEL = 'lvl'
export const PLACE = 'here'

/** Where a row is: `dropped` is on a page before, and the page starts inside a group that is `around`. */
export const PLACES = { dropped: 0, around: 1, after: 2 } as const

export interface GroupPagePlan {
    readonly statement: Statement
    readonly levels: readonly LevelPlan[]
    /** The ids of the currencies that the totals are apart for. */
    readonly currencies: readonly string[]
    /** On the rows of the totals. */
    readonly wholes: readonly WholePlan[]
    readonly probes: readonly ProbePlan[]
    readonly isFilled: (level: number) => boolean
    readonly cursor?: GroupCursor
}

export interface GroupPageInput extends LevelsInput {
    readonly limit: number
    /** Reads the cursor of the run for the order of these levels. */
    readonly readCursor: (
        levels: readonly LevelPlan[],
        currencies: number
    ) => GroupCursor | undefined
}

/** The totals of the whole report, one row for each currency. */
export function compileTotals(rows: ReportRows, input: { expansion: Expansion; isEmpty: boolean }) {
    const levels = new Levels(rows, input)
    const { sources, steps } = levels.finish()
    const total = levels.level(0)
    return {
        level: total.result,
        currencies: levels.currencyIds,
        wholes: levels.wholes,
        probes: levels.probes,
        statement: statement(sources, sql`SELECT * FROM ${total.shownName}`, steps),
    }
}

const position = (level: number) => `pos${level}`
const column = (name: string) => sql`${alias(name)}`

const isAt = (keys: readonly SortKey[], values: readonly KeyValue[]) =>
    sql.join([sql`1`, ...keys.map((key, i) => sql`${key.column} IS ${values[i] ?? null}`)], ' AND ')

class GroupPage {
    readonly #currencyKeys: readonly SortKey[]
    /** The columns of all levels. */
    readonly #names: readonly string[]
    readonly #positions: readonly string[]

    constructor(
        readonly levels: Levels,
        readonly expansion: Expansion,
        readonly cursor: GroupCursor | undefined
    ) {
        this.#currencyKeys = Array.from({ length: levels.currencies }, (_, i) => {
            const name = currencyName(i)
            return { of: name, name, column: column(name), isDescending: false }
        })
        this.#names = [LEVEL, ...new Set(levels.levels.flatMap(level => level.names))]
        this.#positions = levels.plan.groups.map((_, i) => position(i + 1))
    }

    /** The place of a group whose parent is around the start of the page. */
    #placeInside(level: number, order: readonly SortKey[]): Expression {
        const { path, isIn } = this.cursor ?? { path: [], isIn: false }
        const values = path[level - 1]
        const { dropped, around, after } = PLACES
        // Deeper than the row where the page before ended
        if (!values) return sql`${after}`
        // The rows of a group that has moved between two pages are not around the start
        const same = level === path.length && !isIn ? dropped : around
        return sql`(CASE WHEN ${isAt(order, values)} THEN ${same} WHEN ${rowsAfter(order, values)} THEN ${after} ELSE ${dropped} END)`
    }

    /** The place of a group of this level. `upplace` is that of its parent. */
    #place(level: number, order: readonly SortKey[]): Expression {
        const { cursor } = this
        const { dropped, around, after } = PLACES
        if (!cursor) return sql`${after}`
        const inside = this.#placeInside(level, order)
        if (level > 1) {
            return sql`(CASE WHEN upplace = ${around} THEN ${inside} ELSE ${after} END)`
        }
        if (this.#currencyKeys.length === 0) return inside
        const codes = cursor.key
            .slice(cursor.path.length)
            .map(code => (code === null ? null : String(code)))
        const keys = this.#currencyKeys
        return sql`(CASE WHEN ${isAt(keys, codes)} THEN ${inside} WHEN ${rowsAfter(keys, codes)} THEN ${after} ELSE ${dropped} END)`
    }

    /** The rows of all levels as one set. A row has no value in the columns that only other levels have. */
    #union(): Step {
        const { levels, rows } = this.levels
        const all = this.#names.slice(1)
        const nothing = sql`NULL`
        const parts = levels.map(({ index, shownName, names }) => {
            const list = all.map(one =>
                names.includes(one) ? column(one) : sql`${nothing} AS ${alias(one)}`
            )
            return sql`SELECT ${index} AS ${alias(LEVEL)}, ${sql.join(list, ', ')} FROM ${shownName}`
        })
        return { name: rows.names.next('s'), select: sql.join(parts, ' UNION ALL ') }
    }

    /**
     * Gives each group of a level its position among its siblings, and gives the groups below it that position too. It drops
     * what is under a closed group and what is before the page. Each step reads the one before one time: SQLite writes a step
     * again at each place that reads it, and it takes 1,000 parts at most.
     */
    #levelSteps({ index, names, result }: GroupLevel, from: Name): Step[] {
        const { levels, expansion } = this
        const isOwn = sql`${column(LEVEL)} = ${index}`
        const isUnder = sql`${column(LEVEL)} > ${index}`
        const isInlined = names.includes('inl') ? sql`inl` : undefined
        // Only the groups under an open one are left
        const isOpen = expansion.test(index, levels.currencies, sql`1`, isInlined)
        const siblings = listOf([LEVEL, ...levels.names(index - 1)])
        const [own, shared] = [levels.rows.names.next('s'), levels.rows.names.next('s')]
        const cells = [
            sql`(CASE WHEN ${isOwn} THEN row_number() OVER (PARTITION BY ${siblings} ORDER BY ${orderOf(result.order)}) END) AS ownpos`,
            sql`(CASE WHEN ${isOwn} THEN ${isOpen} END) AS ownopen`,
            sql`(CASE WHEN ${isOwn} THEN ${this.#place(index, result.order)} END) AS ownplace`,
        ]
        const list = listOf([...this.#names, ...this.#positions.slice(0, index - 1)])
        // A level above has no key here, which looks like a blank one
        const within = sql`(PARTITION BY ${column(LEVEL)} < ${index}, ${listOf(levels.names(index))})`
        const spread = [
            sql`max(ownpos) OVER ${within} AS ${alias(position(index))}`,
            sql`max(ownopen) OVER ${within} AS upopen`,
            sql`max(ownplace) OVER ${within} AS upplace`,
            sql`(CASE WHEN ${isOwn} THEN ownplace ELSE ${column(PLACE)} END) AS ${alias(PLACE)}`,
        ]
        const isLeft = sql`${column(LEVEL)} < ${index} OR (upplace > ${PLACES.dropped} AND (NOT ${isUnder} OR upopen))`
        return [
            { name: own, select: sql`SELECT *, ${sql.join(cells, ', ')} FROM ${from}` },
            {
                name: shared,
                select: sql`SELECT * FROM (SELECT ${list}, ${sql.join(spread, ', ')} FROM ${own}) WHERE ${isLeft}`,
            },
        ]
    }

    /** The rows of all levels that show, with their positions. */
    #placed() {
        const { levels } = this.levels
        const { sources, steps } = this.levels.finish()
        const union = this.#union()
        const start = this.levels.rows.names.next('s')
        steps.push(union, {
            name: start,
            select: sql`SELECT *, ${PLACES.after} AS ${alias(PLACE)}, ${PLACES.after} AS upplace FROM ${union.name}`,
        })
        let last = start
        for (const level of levels.slice(1)) {
            const added = this.#levelSteps(level, last)
            steps.push(...added)
            last = added.at(-1)?.name ?? last
        }
        return { sources, steps, last }
    }

    #orderFrom(first: Expression): Expression {
        const currencies = this.levels.currencies > 0 ? [orderOf(this.#currencyKeys)] : []
        // A parent has no position on the levels below it, and a blank is first
        const positions = this.#positions.length > 0 ? [listOf(this.#positions)] : []
        return sql.join([first, ...currencies, ...positions], ', ')
    }

    /** All rows up to `cap`, those of the outer levels first. One row more tells that rows are left out. */
    whole(cap: number): Statement {
        const { sources, steps, last } = this.#placed()
        const order = this.#orderFrom(column(LEVEL))
        const isSection = this.#isSection()
        if (!isSection) {
            const rows = sql`SELECT * FROM ${last} ORDER BY ${order} LIMIT ${cap + 1}`
            return statement(sources, rows, steps)
        }
        // The computed rows of a layout read their sections also when the report has no place for them
        const numbered = sql`SELECT *, row_number() OVER (ORDER BY ${order}) AS seen FROM ${last}`
        const rows = sql`SELECT * FROM (${numbered}) WHERE seen <= ${cap + 1} OR ${isSection} ORDER BY seen`
        return statement(sources, rows, steps)
    }

    #isSection(): Expression | undefined {
        const { layout = [] } = this.levels.plan.spec
        const keys = layout.flatMap(({ section, key }) =>
            section ? [sql`${column(keyName(0))} IS ${sectionValue(key) ?? null}`] : []
        )
        if (keys.length === 0) return
        return sql`(${column(LEVEL)} = 1 AND (${sql.join(keys, ' OR ')}))`
    }

    /**
     * All rows for a file: the totals, then each group before the groups in it. A blank currency is last, as the order of
     * the totals of a result has it.
     */
    stream(): Statement {
        const { sources, steps, last } = this.#placed()
        const currencies = this.#currencyKeys.flatMap(key => [
            sql`${key.column} IS NULL`,
            sql`${key.column}`,
        ])
        const order = sql.join(
            [sql`(${column(LEVEL)} <> 0)`, ...currencies, listOf(this.#positions)],
            ', '
        )
        return statement(sources, sql`SELECT * FROM ${last} ORDER BY ${order}`, steps)
    }

    /** One group more than the page has room for tells that there is a next page. */
    page(limit: number): Statement {
        const { sources, steps, last } = this.#placed()
        // The totals are last
        const order = this.#orderFrom(sql`(${column(LEVEL)} = 0)`)
        const counted = sql`sum(${this.#isCounted()}) OVER (ORDER BY ${order} ROWS UNBOUNDED PRECEDING) AS seen`
        const page = sql`SELECT * FROM (SELECT *, ${counted} FROM ${last}) WHERE ${column(LEVEL)} = 0 OR seen <= ${limit + 1} ORDER BY ${order}`
        return statement(sources, page, steps)
    }

    /**
     * One row for each class of group rows, the rows with the same level and the same values of `by`: one row of the
     * class, its number of rows in `tally_groups` and the sum of their `cnt` in `tally_rows`.
     */
    classes(by: readonly Expression[]): Statement {
        const { sources, steps, last } = this.#placed()
        const groups = sql.join([column(LEVEL), ...by], ', ')
        const rows = sql`SELECT *, count(${column(LEVEL)}) AS tally_groups, sum(cnt) AS tally_rows FROM ${last} WHERE ${column(LEVEL)} > 0 GROUP BY ${groups}`
        return statement(sources, rows, steps)
    }

    /** What makes the rows of a file for one group row differ from those for another one, without their keys. */
    classKeys(): Expression[] {
        const { levels, currencies } = this.levels
        const cells = levels.slice(1).flatMap(({ result }) => [...result.cells, ...result.opening])
        const named = (name: string) => this.#names.includes(name)
        const keys = this.levels.plan.groups.map((_, i) => sql`${column(keyName(i))} IS NULL`)
        return [
            sql`cnt = 0`,
            ...(named('kid') ? [sql`kid IS NULL OR kid > 0`] : []),
            ...(named('inl') ? [sql`coalesce(inl, 0)`] : []),
            ...keys,
            ...Array.from({ length: currencies }, (_, i) => column(currencyName(i))),
            ...cells.flatMap(({ codeName, mixed }) =>
                [codeName, mixed].flatMap(name => (name && named(name) ? [column(name)] : []))
            ),
        ]
    }

    /** The blank key of a level with `blank: skip` and an inlined group show no row: those below take their place. */
    #isCounted(): Expression {
        const tests = [sql`${column(LEVEL)} > 0`, sql`${column(PLACE)} = ${PLACES.after}`]
        for (const [i, { group }] of this.levels.plan.groups.entries()) {
            if (group.blank !== 'skip') continue
            tests.push(sql`NOT (${column(LEVEL)} = ${i + 1} AND ${column(keyName(i))} IS NULL)`)
        }
        if (this.#names.includes('inl')) tests.push(sql`NOT coalesce(inl, 0)`)
        return sql`(${sql.join(tests, ' AND ')})`
    }
}

const planOf = (levels: Levels) => ({
    levels: levels.levels.map(level => level.result),
    currencies: levels.currencyIds,
    wholes: levels.wholes,
    probes: levels.probes,
    isFilled: (level: number) => levels.fills.adds(level),
})

export function compileGroups(
    rows: ReportRows,
    { limit, readCursor, ...input }: GroupPageInput
): GroupPagePlan {
    const levels = new Levels(rows, input)
    const plan = planOf(levels)
    const cursor = readCursor(plan.levels, levels.currencies)
    const page = new GroupPage(levels, input.expansion, cursor)
    return { ...plan, cursor, statement: page.page(limit) }
}

/** All groups of a report with groups, for a file. */
export function compileStream(rows: ReportRows, input: LevelsInput): GroupPagePlan {
    const levels = new Levels(rows, input)
    const page = new GroupPage(levels, input.expansion, undefined)
    return { ...planOf(levels), statement: page.stream() }
}

/** The classes of the groups of `compileStream`, with the same rights. It tells what a file holds before its rows. */
export function compileClasses(rows: ReportRows, input: LevelsInput): Statement {
    const page = new GroupPage(new Levels(rows, input), input.expansion, undefined)
    return page.classes(page.classKeys())
}

/** The groups of a report that shows all of them on each page: up to `cap` rows, and one more when there are others. */
export function compileWhole(rows: ReportRows, input: LevelsInput, cap: number): GroupPagePlan {
    const levels = new Levels(rows, input)
    const page = new GroupPage(levels, input.expansion, undefined)
    return { ...planOf(levels), statement: page.whole(cap) }
}

/** The key of a group from a row of its level or of a level below it. */
export const groupKeyOf = (
    row: Readonly<Record<string, CellValue>>,
    level: number,
    currencies: number
): CellValue[] => {
    // With no list in between: a file makes a key for each of its groups several times
    const key: CellValue[] = []
    for (let i = 0; i < level; i++) key.push(row[keyName(i)] ?? null)
    for (let i = 0; i < currencies; i++) key.push(row[currencyName(i)] ?? null)
    return key
}
