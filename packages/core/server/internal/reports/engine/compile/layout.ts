import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    addProbes,
    type ProbePlan,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { currencyName } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import type {
    LevelCell,
    LevelPlan,
    PivotCell,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import { Scope, SqlPlace } from '@tinycld/core/server/internal/reports/engine/compile/place'
import type { Probe } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { Computed, Select } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    blankFor,
    type Code,
    codeId,
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    alias,
    aliasText,
    type Expression,
    rowsSql,
    type Statement,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { checkerOf } from '@tinycld/core/shared/internal/reports/definition/check'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
import { applyOperator } from '@tinycld/core/shared/internal/reports/definition/functions'
import type { ColumnPlan, Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { ReportSpec, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import { hasRowTotal } from '@tinycld/core/shared/internal/reports/definition/sizes'
import { isFigure } from '@tinycld/core/shared/internal/reports/definition/values'
import { partOf } from '@tinycld/core/shared/internal/reports/definition/walk'

// The computed rows of a layout. The run has the rows of the sections already, and gives their figures to this statement as
// bound values: one row for each currency of the totals. So the statement reads a table only for a lookup. A cell that a later
// row reads is one column of a step, compiled one time.

type LayoutItem = NonNullable<ReportSpec['layout']>[number]

/** The rows that a section shows when no row of the report is in it. */
export const EMPTY_SECTION = '~'
/** The total of a section with the computed rows inside it. No id of a layout has this character. */
export const sectionTotal = (section: string) => `~${section}`

/** The cells of a computed row. */
export type ComputedPlan = Pick<LevelPlan, 'cells' | 'rest' | 'pivot'>

/** A value that the run gives: of the row of a section, by its name there. */
export interface GivenValue {
    readonly section: string
    readonly name: string
}

/** The run that the layout is of. */
interface RunOfLayout extends Facts {
    readonly plan: Plan
    readonly tables: ReadonlyMap<string, SourceTable>
}

export interface LayoutInput {
    /** The cells of the sections. */
    readonly level: LevelPlan
    /** The ids of the currencies that the totals are apart for. */
    readonly currencies: readonly string[]
    readonly columns: readonly LayoutColumn[]
    /** One list for each currency of the totals: its codes, then these values. */
    readonly valuesOf: (given: readonly GivenValue[]) => readonly (readonly unknown[])[]
}

export interface LayoutPlan {
    readonly statement: Statement
    /** By the id of the row. */
    readonly rows: ReadonlyMap<string, ComputedPlan>
    readonly probes: readonly ProbePlan[]
}

/** A column of the result with figures. `pivot`: the place of a column of the pivot. */
export interface LayoutColumn {
    readonly column: ColumnPlan
    readonly pivot?: number
}

/** The name of the place of a row in the list that the run gives. */
export const BLOCK = 'block'

// A call of the server holds one statement at a time, and a node of a formula takes up to 7 KiB of its memory
const MOST_NODES = 150
// Each statement reads the rows of its lookups again, which can be all lines of a ledger. So a layout with lookups has fewer
// of them: one if it is small, because a small definition leaves more memory
const MOST_NODES_WITH_LOOKUPS = { alone: 600, inPart: 300 }
// SQLite takes 2,000 columns, and a cell has up to three: its value, its currency and its mark. One column of the report can
// have more cells than a part
const MOST_COLUMNS = 1900

interface ComputedRow {
    readonly id: string
    readonly item: Pick<LayoutItem, 'formula' | 'cells' | 'within'>
    readonly at: string
    /** The rows that each section has above this one. */
    readonly within: ReadonlyMap<string, readonly ComputedRow[]>
}

/** The computed rows, the totals of the sections that have such rows in them, and the row of an empty section. */
function computedRows(layout: readonly LayoutItem[]): ComputedRow[] {
    const within = new Map<string, readonly ComputedRow[]>()
    const rows: ComputedRow[] = []
    for (const [i, item] of layout.entries()) {
        if (!item.row) continue
        const row = { id: item.row, item, at: `layout.${i}`, within: new Map(within) }
        rows.push(row)
        if (item.within) within.set(item.within, [...(within.get(item.within) ?? []), row])
    }
    const totalOf = (section: string, id: string, at: string) =>
        rows.push({ id, item: { formula: { subtotal: section } }, at, within })
    for (const [i, { section }] of layout.entries()) {
        if (section && within.has(section)) totalOf(section, sectionTotal(section), `layout.${i}`)
    }
    totalOf(EMPTY_SECTION, EMPTY_SECTION, 'layout')
    return rows
}

const isOnLevels = ({ nest, toneOf, column: { writeIn } }: ColumnPlan) =>
    nest === 0 && !toneOf && !writeIn

/** The columns that a derived column reads, with itself. */
function readsOf(plan: Plan, column: ColumnPlan, found = new Set<ColumnPlan>()) {
    if (found.has(column)) return found
    found.add(column)
    const { id, formula } = column.column
    if (plan.derived.has(id) && formula) addReads(plan, formula, found)
    return found
}

function addReads(plan: Plan, { col, args = [] }: SpecNode, found: Set<ColumnPlan>) {
    const read = col ? plan.byId.get(col) : undefined
    if (read) readsOf(plan, read, found)
    for (const arg of args) addReads(plan, arg, found)
}

/** The columns that computed rows have figures in, in parts that one statement has room for. */
export function layoutParts(plan: Plan, pivots: number): LayoutColumn[][] {
    const { layout = [] } = plan.spec
    const divided = new Set([...plan.percents.values()].map(({ of }) => of))
    const columns = plan.columns.filter(column => {
        const { id, hidden } = column.column
        const isRead = isOnLevels(column) && isFigure(plan.levelTypes.get(id) ?? '')
        return isRead && !plan.percents.has(id) && (!hidden || divided.has(column))
    })
    const cell = plan.pivot?.cell
    const all: LayoutColumn[] = [
        ...columns.map(column => ({ column })),
        ...(cell ? Array.from({ length: pivots }, (_, pivot) => ({ column: cell, pivot })) : []),
    ]
    const rows = computedRows(layout)
    // Not `plan.lookups` alone: it also has those of the filter and of the rows, which no statement of the layout reads
    const derived = plan.columns.filter(({ column }) => plan.derived.has(column.id))
    const formulas = [
        ...rows.flatMap(({ item }) => [item.formula, ...Object.values(item.cells ?? {})]),
        ...derived.map(({ column }) => column.formula),
    ]
    if (!formulas.some(node => node && readsLookup(plan, node))) {
        return divide(plan, rows, all, MOST_NODES)
    }
    const one = divide(plan, rows, all, MOST_NODES_WITH_LOOKUPS.alone)
    return one.length === 1 ? one : divide(plan, rows, all, MOST_NODES_WITH_LOOKUPS.inPart)
}

const readsLookup = (plan: Plan, node: SpecNode): boolean =>
    plan.lookups.has(node) || (node.args ?? []).some(arg => readsLookup(plan, arg))

/** `all` in parts with at most `most` nodes. A column with more is a part of its own. */
function divide(
    plan: Plan,
    rows: readonly ComputedRow[],
    all: readonly LayoutColumn[],
    most: number
): LayoutColumn[][] {
    const inPivot = all.some(({ pivot }) => pivot !== undefined) ? sizeOf(plan, rows) : 0
    const parts: LayoutColumn[][] = []
    let read = new Set<ColumnPlan>()
    let size = 0
    for (const one of all) {
        const own = one.pivot === undefined ? readsOf(plan, one.column) : new Set<ColumnPlan>()
        const sizeWithout = (known: ReadonlySet<ColumnPlan>) => {
            const more = [...own].filter(column => !known.has(column))
            const start = one.pivot === undefined ? 0 : inPivot
            return more.reduce((sum, column) => sum + sizeOf(plan, rows, column), start)
        }
        const next = size + sizeWithout(read)
        const part = parts.at(-1)
        if (part && next <= most) {
            part.push(one)
            read = new Set([...read, ...own])
            size = next
        } else {
            parts.push([one])
            read = own
            size = sizeWithout(new Set())
        }
    }
    return parts.length > 0 ? parts : [[]]
}

/** The nodes of the formulas of all rows in a column. Without `column`, in a column of the pivot. */
function sizeOf(plan: Plan, rows: readonly ComputedRow[], column?: ColumnPlan): number {
    const { id = '', formula } = column?.column ?? {}
    const derived = plan.derived.has(id) ? formula : undefined
    return rows.reduce((sum, row) => {
        const { item } = row
        const own = (column && partOf(item.cells, id)) ?? derived ?? item.formula
        return sum + (own ? nodesOf(plan, row, own) : 1)
    }, 0)
}

/** The total of a section adds the rows in it. All cells of a statement share a lookup that reads no section. */
function nodesOf(plan: Plan, row: ComputedRow, node: SpecNode): number {
    if (plan.lookups.has(node) && !readsSection(plan, node)) return 1
    const parts = [...(node.args ?? []), node.where, plan.lookups.get(node)]
    const inside = row.within.get(node.subtotal ?? '')?.length ?? 0
    return parts.reduce((sum, part) => sum + (part ? nodesOf(plan, row, part) : 0), 1 + inside)
}

class LayoutCompiler {
    readonly plan: Plan
    readonly scope: Scope
    readonly computed: Computed
    readonly #blocks
    readonly #sections: ReadonlyMap<string, LevelCell>
    readonly #given = new Map<string, GivenValue & { readonly place: number }>()
    readonly #rows: ReadonlyMap<string, ComputedRow>
    readonly #blank = new Map<string, boolean>()
    readonly #probes: Probe[] = []

    constructor(
        readonly facts: RunOfLayout,
        readonly input: LayoutInput
    ) {
        this.plan = facts.plan
        this.scope = new Scope(checkerOf(facts.plan), facts.tables, facts)
        this.#blocks = this.scope.names.next('s')
        const codes = new Set(input.currencies.map((_, i) => currencyName(i)))
        this.computed = new Computed(this.scope.names, {
            set: this.#blocks,
            has: name => codes.has(aliasText(name)),
        })
        const { cells, rest } = input.level
        this.#sections = new Map([...cells, ...rest].map(cell => [cell.plan.column.id, cell]))
        const rows = computedRows(facts.plan.spec.layout ?? [])
        this.#rows = new Map(rows.map(row => [row.id, row]))
    }

    row(id: string) {
        return this.#rows.get(id)
    }

    probe(at: string, mark: Expression) {
        this.#probes.push({ at, mark })
    }

    /** The codes of the currencies are first in the list. */
    #read(section: string, name: string): Expression {
        const key = `${section}:${name}`
        const place = this.#given.get(key)?.place ?? this.input.currencies.length + this.#given.size
        this.#given.set(key, { section, name, place })
        return sql`(doc ->> ${place})`
    }

    /** The currency of the sections in a column. One that the cell itself has is only that of its section. */
    #codeOf(section: string, { column, pivot }: LayoutColumn): Code | undefined {
        const { code, codeName } = this.#sections.get(column.column.id) ?? {}
        if (!code || !('id' in code) || code.isParam) return code
        const i = this.input.currencies.indexOf(code.id)
        if (i >= 0) return { ...code, fragment: sql`${alias(currencyName(i))}` }
        if (section === EMPTY_SECTION || !codeName || pivot !== undefined) return
        return {
            ...code,
            places: undefined,
            id: `section:${section}:${code.id}`,
            fragment: this.#read(section, codeName),
        }
    }

    /** The total of a section without the computed rows in it. An empty one counts as zero. */
    section(section: string, place: LayoutColumn): SqlValue {
        const { column, pivot } = place
        const { id } = column.column
        const type = this.plan.levelTypes.get(id) ?? ''
        const code = this.#codeOf(section, place)
        if (section === EMPTY_SECTION) {
            const hasFigure = pivot !== undefined || hasRowTotal(this.plan, column)
            return { type, code, fragment: hasFigure ? sql`0` : sql`NULL` }
        }
        const cell: PivotCell | undefined =
            pivot === undefined ? this.#sections.get(id) : this.input.level.pivot[pivot]
        if (!cell) return { type, code, fragment: sql`0` }
        const isMixed = cell.mixed && sql`coalesce(${this.#read(section, cell.mixed)}, 0)`
        const fragment = sql`coalesce(${this.#read(section, cell.value)}, 0)`
        return withBlank({ type, code, fragment, ...(isMixed && { isMixed }) })
    }

    /** A later row that reads the cell reads this one: its sections have the rows above its own place. */
    cell(row: ComputedRow, place: LayoutColumn): SqlValue {
        return this.computed.once(`${row.id}:${place.column.column.id}:${place.pivot ?? ''}`, () =>
            withBlank(this.#cell(row, place))
        )
    }

    #cell(row: ComputedRow, place: LayoutColumn): SqlValue {
        const { plan } = this
        const { item, at } = row
        const { id, formula } = place.column.column
        const nothing: SqlValue = { type: plan.levelTypes.get(id) ?? '', fragment: sql`NULL` }
        const own = new LayoutPlace(this, row, place)
        if (place.pivot === undefined) {
            if (plan.percents.has(id) || this.#isBlank(row, place.column)) return nothing
            const cell = partOf(item.cells, id)
            if (cell) return evaluate<SqlValue>(own, cell, `${at}.cells.${id}`)
            if (formula && plan.derived.has(id)) {
                return evaluate<SqlValue>(
                    new DerivedPlace(this, row, place),
                    formula,
                    `${at}.formula`
                )
            }
        }
        return item.formula ? evaluate<SqlValue>(own, item.formula, `${at}.formula`) : nothing
    }

    /** The sections that the cell reads have no value in this column. */
    #isBlank(row: ComputedRow, column: ColumnPlan): boolean {
        const key = `${row.id}:${column.column.id}`
        const answer = this.#blank.get(key) ?? this.#findBlank(row, column)
        this.#blank.set(key, answer)
        return answer
    }

    #findBlank(row: ComputedRow, column: ColumnPlan): boolean {
        const { plan } = this
        const { id } = column.column
        if (plan.percents.has(id)) return false
        const derived = plan.derived.has(id) ? column.column.formula : undefined
        const formula = partOf(row.item.cells, id) ?? derived ?? row.item.formula
        return formula !== undefined && this.#readsBlank(row, column, formula)
    }

    #readsBlank(row: ComputedRow, column: ColumnPlan, node: SpecNode): boolean {
        const { subtotal, col, args = [] } = node
        if (subtotal) {
            const earlier = subtotal === EMPTY_SECTION ? undefined : this.row(subtotal)
            return earlier ? this.#isBlank(earlier, column) : column.blankReadLevel > 1
        }
        const read = col ? this.plan.byId.get(col) : undefined
        if (read) return this.#isBlank(row, read)
        return args.some(arg => this.#readsBlank(row, column, arg))
    }

    /** `name`: the start of the names of the cell. */
    #levelCell(select: Select, value: SqlValue, plan: ColumnPlan, name: string): LevelCell {
        const { code, fragment } = value
        const blank = blankFor(value)
        const shown = select.add(`v${name}`, fragment)
        const codeName = this.#codeName(select, code, plan, `k${name}`)
        const mixed = blank && select.add(`m${name}`, blank)
        // A layout can have thousands of cells, so none has an empty property
        return {
            plan,
            value: shown,
            ...(code && { code }),
            ...(codeName && { codeName }),
            ...(mixed && { mixed }),
        }
    }

    /** Also the one currency of a source, when it is not that of the column. */
    #codeName(select: Select, code: Code | undefined, { column }: ColumnPlan, name: string) {
        if (!code) return
        if ('id' in code) {
            const i = this.input.currencies.indexOf(code.id)
            return i < 0 ? select.add(name, code.fragment) : currencyName(i)
        }
        const known = this.#sections.get(column.id)?.code
        if (known && codeId(known) === codeId(code)) return
        return select.add(name, sql`${this.facts.currencyOf(code.source) || null}`)
    }

    #compileRow(select: Select, row: ComputedRow, r: number): ComputedPlan {
        const cells: LevelCell[] = []
        const rest: LevelCell[] = []
        const pivot: PivotCell[] = []
        for (const place of this.input.columns) {
            const { column, pivot: j } = place
            const value = this.cell(row, place)
            if (j === undefined) {
                const name = `${r}x${this.plan.columns.indexOf(column)}`
                const cell = this.#levelCell(select, value, column, name)
                const list = column.column.hidden ? rest : cells
                list.push(cell)
                continue
            }
            const blank = blankFor(value)
            pivot[j] = {
                value: select.add(`v${r}p${j}`, value.fragment),
                mixed: blank && select.add(`m${r}p${j}`, blank),
            }
        }
        return { cells, rest, pivot }
    }

    #blockStep() {
        const given = [...this.#given.values()]
        const list = JSON.stringify(this.input.valuesOf(given))
        const codes = this.input.currencies.map(
            (_, i) => sql`value ->> ${i} AS ${alias(currencyName(i))}`
        )
        const all = sql.join([sql`key AS ${alias(BLOCK)}`, ...codes, sql`value AS doc`], ', ')
        return { name: this.#blocks, select: sql`SELECT ${all} FROM json_each(${list})` }
    }

    compile(): LayoutPlan {
        const select = new Select()
        select.add(BLOCK, sql`${alias(BLOCK)}`)
        const rows = new Map(
            [...this.#rows.values()].map((row, r) => [row.id, this.#compileRow(select, row, r)])
        )
        const probes = addProbes(select, this.#probes)
        if (Math.max(this.computed.width, select.names.length) > MOST_COLUMNS) {
            throw new Refused(
                'layout',
                'the computed rows of the layout have too many cells; use fewer rows or columns'
            )
        }
        const { steps, from, where } = this.computed.steps(sql`${this.#blocks}`)
        const one = { name: alias('v'), rows: rowsSql`SELECT 1 AS ${alias('one')}` }
        return {
            rows,
            probes,
            statement: statement(
                [one, ...this.scope.sources()],
                sql`SELECT ${select.list} FROM ${from} WHERE ${where}`,
                [this.#blockStep(), ...steps]
            ),
        }
    }
}

/** A cell of a computed row: a formula of section totals and of the cells of earlier rows in the same column. */
class LayoutPlace extends SqlPlace {
    override readonly isGrouped = true

    constructor(
        readonly layout: LayoutCompiler,
        readonly row: ComputedRow,
        readonly place: LayoutColumn
    ) {
        super(layout.scope)
    }

    override get computed(): Computed {
        return this.layout.computed
    }

    override probe(at: string, mark: Expression): boolean {
        this.layout.probe(at, mark)
        return true
    }

    /** A lookup that reads a section has another value in each cell. All cells share the others. */
    override lookupKey(node: SpecNode): string {
        const { column, pivot } = this.place
        const isOwn = readsSection(this.checker.plan, node)
        return isOwn ? `${this.row.id}:${column.column.id}:${pivot ?? ''}` : ''
    }

    column(id: string): SqlValue {
        throw new Error(`a computed row reads no column ${id}`)
    }

    path(): SqlValue {
        throw new Error('a computed row reads no path')
    }

    override subtotal(id: string, at: string): SqlValue {
        const { layout, row, place } = this
        const earlier = id === EMPTY_SECTION ? undefined : layout.row(id)
        if (earlier) return layout.cell(earlier, place)
        const section = layout.section(id, place)
        const inside = row.within.get(id) ?? []
        if (inside.length === 0) return section
        const args = [section, ...inside.map(one => layout.cell(one, place))]
        const call = { op: 'add', node: { op: 'add' as const }, args, at }
        return withBlank(this.operator(applyOperator(call), call))
    }
}

/** The formula of a column that reads other cells of its row only: a computed row computes it from its own cells. */
class DerivedPlace extends LayoutPlace {
    override column(id: string): SqlValue {
        const { plan } = this.checker
        const column = this.checker.columnPlan(id, '')
        const type = plan.levelTypes.get(id) ?? ''
        if (!isFigure(type)) return { type, fragment: sql`NULL` }
        return this.layout.cell(this.row, { column })
    }
}

function readsSection({ lookups }: Pick<Plan, 'lookups'>, node: SpecNode): boolean {
    const parts = [...(node.args ?? []), node.where, lookups.get(node)]
    return Boolean(node.subtotal) || parts.some(part => part && readsSection({ lookups }, part))
}

export const compileLayout = (facts: RunOfLayout, input: LayoutInput): LayoutPlan =>
    new LayoutCompiler(facts, input).compile()
