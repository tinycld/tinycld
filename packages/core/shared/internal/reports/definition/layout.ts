import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import { type Checker, enter, type OpenColumns, RowContext } from './checker'
import { evaluate } from './context'
import type { Currency } from './currency'
import { applyOperator } from './functions'
import type { ColumnPlan, ResultType } from './plan'
import { Refused } from './problems'
import type { ReportSpec, SpecHop, SpecNode } from './schema'
import { isFigure, type Value, withCurrency } from './values'
import { partOf, walk } from './walk'

type LayoutItem = NonNullable<ReportSpec['layout']>[number]

const MOST_ROW_NODES = 2000
const MOST_LAYOUT_NODES = 20_000

/** A computed row, with the rows that each section has above it. */
interface ComputedRow {
    item: LayoutItem
    at: string
    within: ReadonlyMap<string, readonly ComputedRow[]>
    /** By column: the cells that were checked, and whether a cell is blank. */
    cells: Map<string, Value>
    blank: Map<string, boolean>
}

const newRow = (item: LayoutItem, at: string, within: ComputedRow['within']): ComputedRow => ({
    item,
    at,
    within,
    cells: new Map(),
    blank: new Map(),
})

/** The computed rows of a layout. Each has one cell for each column with figures, from the section totals above it. */
export class LayoutChecker {
    readonly #sections = new Map<string, string>()
    readonly #rows = new Map<string, ComputedRow>()
    readonly #within = new Map<string, readonly ComputedRow[]>()
    /**
     * The sections and rows that a formula of the layout reads. Only these rows are kept: the cells of 190 rows with 99
     * columns take more memory than a call to the server has.
     */
    readonly isRead: ReadonlySet<string>

    constructor(
        readonly checker: Checker,
        /** The currency of each column on the rows of the first group. */
        readonly currencies: ReadonlyMap<string, Currency | undefined>
    ) {
        const { spec, lookups } = checker.plan
        const read = new Set<string>()
        for (const { formula, cells } of spec.layout ?? []) {
            for (const node of [formula, ...Object.values(cells ?? {})]) {
                if (node) walk(node, '', lookups, ({ subtotal }) => subtotal && read.add(subtotal))
            }
        }
        this.isRead = read
    }

    typeOf(id: string): ResultType {
        return this.checker.plan.levelTypes.get(id) ?? ''
    }

    check() {
        const { layout = [] } = this.checker.plan.spec
        const sizes = new LayoutSizes(this)
        for (const [i, item] of layout.entries()) {
            const at = `layout.${i}`
            if (item.section) {
                this.#sections.set(item.section, at)
                continue
            }
            sizes.add(item, at)
            const row = newRow(item, at, new Map(this.#within))
            this.#checkRow(row)
            const { row: id = '' } = item
            if (this.isRead.has(id)) this.#rows.set(id, row)
            if (!item.within) continue
            this.#within.set(item.within, [...(this.#within.get(item.within) ?? []), row])
        }
        // The total of a section with computed rows in it is one more row
        for (const [section, at] of this.#sections) {
            if (!this.#within.has(section)) continue
            const item: LayoutItem = { row: `~${section}`, formula: { subtotal: section } }
            sizes.add(item, at)
            this.#checkRow(newRow(item, at, this.#within))
        }
    }

    #checkRow(row: ComputedRow) {
        for (const id of Object.keys(row.item.cells ?? {}).sort()) {
            if (isFigure(this.typeOf(id))) continue
            throw new Refused(`${row.at}.cells.${id}`, 'cells name number and amount columns')
        }
        if (row.item.formula) this.#formula(row, undefined, `${row.at}.formula`)
        for (const column of this.checker.plan.columns) {
            // Also for a column with no figure: a cell of a later row can ask for it, and then the answer must be here. If not,
            // the search goes down through all rows before it.
            this.#isBlank(row, column)
            if (isFigure(this.typeOf(column.column.id))) this.cell(row, column, `${row.at}.formula`)
        }
    }

    row(id: string): ComputedRow | undefined {
        return this.#rows.get(id)
    }

    hasSection(id: string): boolean {
        return this.#sections.has(id)
    }

    /** The cell of a computed row. `at` is the part that reads it. */
    cell(row: ComputedRow, column: ColumnPlan | undefined, at: string): Value {
        const id = column?.column.id ?? ''
        const value = row.cells.get(id) ?? this.#check(row, column, at)
        row.cells.set(id, value)
        return value
    }

    #check(row: ComputedRow, column: ColumnPlan | undefined, at: string): Value {
        if (!column) return this.#formula(row, undefined, at)
        const { plan } = this.checker
        const { id, formula } = column.column
        if (plan.percents.has(id)) return { type: 'percent' }
        if (this.#isBlank(row, column)) return { type: this.typeOf(id) }
        const own = partOf(row.item.cells, id)
        if (own) {
            const cellAt = `${row.at}.cells.${id}`
            const value = evaluate(new LayoutContext(this, row, column), own, cellAt)
            if (isFigure(value.type)) return value
            throw new Refused(cellAt, 'cells name number and amount columns')
        }
        if (formula && plan.derived.has(id)) {
            return evaluate(new DerivedContext(this, row, column), formula, at)
        }
        return this.#formula(row, column, at)
    }

    #formula(row: ComputedRow, column: ColumnPlan | undefined, at: string): Value {
        const { formula } = row.item
        if (!formula) return { type: column ? this.typeOf(column.column.id) : 'number' }
        const value = evaluate(new LayoutContext(this, row, column), formula, at)
        if (isFigure(value.type)) return value
        throw new Refused(at, "a computed row's formula is a number")
    }

    /** The section totals that the cell reads are blank in this column, so the cell is blank. */
    #isBlank(row: ComputedRow, column: ColumnPlan): boolean {
        const { id } = column.column
        const answer = row.blank.get(id) ?? this.#findBlank(row, column)
        row.blank.set(id, answer)
        return answer
    }

    #findBlank(row: ComputedRow, column: ColumnPlan): boolean {
        const { plan } = this.checker
        const { id } = column.column
        if (plan.percents.has(id)) return false
        const own = partOf(row.item.cells, id)
        const derived = plan.derived.has(id) ? column.column.formula : undefined
        const formula = own ?? derived ?? row.item.formula
        if (formula === undefined) return false
        // Only the formula of a column reads columns, and these are in no circle. A formula of the layout that names one is
        // refused later, and here it can name its own column.
        return this.#readsBlank(row, column, formula, formula === derived)
    }

    #readsBlank(
        row: ComputedRow,
        column: ColumnPlan,
        node: SpecNode,
        isOfColumn: boolean
    ): boolean {
        if (node.subtotal) {
            const earlier = this.#rows.get(node.subtotal)
            return earlier ? this.#isBlank(earlier, column) : column.blankReadLevel > 1
        }
        const read = isOfColumn && node.col ? this.checker.plan.byId.get(node.col) : undefined
        if (read) return this.#isBlank(row, read)
        return (node.args ?? []).some(arg => this.#readsBlank(row, column, arg, isOfColumn))
    }
}

/** A cell of a computed row: a formula of section totals and of the cells of earlier rows in the same column. */
class LayoutContext extends RowContext {
    override readonly isGrouped = true

    constructor(
        readonly layout: LayoutChecker,
        readonly row: ComputedRow,
        /** Absent for the check of the formula alone. */
        readonly inColumn: ColumnPlan | undefined,
        open?: OpenColumns
    ) {
        super(layout.checker, open)
    }

    #refuse(at: string): never {
        throw new Refused(
            at,
            "a computed row reads sections' subtotals, earlier rows, params, values and lookups"
        )
    }

    column(id: string, at: string): Value {
        throw new Refused(
            at,
            `a computed row reads sections' subtotals, earlier rows, params, values and lookups: its cell in "${id}" is this formula, so reading the column would read itself`
        )
    }

    path(_path: readonly SpecHop[], at: string): Value {
        return this.#refuse(at)
    }

    override record(_group: string, _path: readonly SpecHop[], at: string): Value {
        return this.#refuse(at)
    }

    override exists(_node: SpecNode, at: string): Value {
        return this.#refuse(at)
    }

    aggregate(_op: Aggregate, _arg: SpecNode, _scale: number, at: string): Value {
        return this.#refuse(at)
    }

    running(_op: string, _arg: SpecNode, at: string): Value {
        return this.#refuse(at)
    }

    override subtotal(id: string, at: string): Value {
        const { layout, row, inColumn: column } = this
        const earlier = layout.row(id)
        if (earlier) return layout.cell(earlier, column, at)
        if (!layout.hasSection(id)) {
            throw new Refused(
                at,
                `the layout has no section or earlier row "${id}"`,
                'unknown_subtotal'
            )
        }
        if (row.item.within === id) {
            throw new Refused(
                at,
                `a row inside "${id}" cannot read that section: it would read itself`
            )
        }
        const inside = row.within.get(id) ?? []
        const section = this.#sectionTotal(id, column)
        if (inside.length === 0) return section
        const args = [section, ...inside.map(one => layout.cell(one, column, at))]
        return applyOperator({ op: 'add', node: {}, args, at })
    }

    #sectionTotal(section: string, column: ColumnPlan | undefined): Value {
        if (!column) return { type: 'number' }
        const { id } = column.column
        const currency = this.layout.currencies.get(id)
        // Two sections can have amounts of two currencies, when the currency is read from the rows
        const own =
            currency?.kind === 'read'
                ? { ...currency, id: `section:${section}:${currency.id}` }
                : currency
        return withCurrency({ type: this.layout.typeOf(id) }, own)
    }
}

/** The formula of a column that reads other cells of its row only: a computed row computes it from its own cells. */
class DerivedContext extends LayoutContext {
    override column(id: string, at: string): Value {
        const read = this.checker.columnPlan(id, at)
        return enter(this.open, id, at, () => {
            const type = this.layout.typeOf(id)
            return isFigure(type) ? this.layout.cell(this.row, read, at) : { type }
        })
    }
}

/** The nodes of each cell with the cells that it reads in their place, as the engine compiles them. */
class LayoutSizes {
    readonly #rows = new Map<string, Map<string, number>>()
    #all = 0

    constructor(readonly layout: LayoutChecker) {}

    add(item: LayoutItem, at: string) {
        const { plan } = this.layout.checker
        const cells = new Map<string, number>()
        for (const { column } of plan.columns) this.#all += this.#cell(item, column.id, cells)
        // A period of the run chooses the columns of a pivot, so here only the most that it can have is known
        this.#all += (plan.pivot?.most ?? 0) * this.#cell(item, '', cells)
        const isRowTooLarge = Math.max(...cells.values()) > MOST_ROW_NODES
        if (isRowTooLarge || this.#all > MOST_LAYOUT_NODES) {
            const isOfPivot = plan.pivot && !isRowTooLarge
            const orColumns = isOfPivot ? ', or lower maxColumns of the pivot' : ''
            throw new Refused(
                at,
                `the layout's computed rows are too large; reference fewer earlier rows${orColumns}`
            )
        }
        const { row = '' } = item
        if (this.layout.isRead.has(row)) this.#rows.set(row, cells)
        if (!item.within) return
        // A section that is read has its computed rows in it
        const section = this.#rows.get(item.within) ?? new Map<string, number>()
        for (const [id, size] of cells) section.set(id, (section.get(id) ?? 0) + size)
        this.#rows.set(item.within, section)
    }

    /** `cells`: the sizes in this row that are known. */
    #cell(item: LayoutItem, id: string, cells: Map<string, number>): number {
        const size = cells.get(id) ?? this.#cellSize(item, id, cells)
        cells.set(id, size)
        return size
    }

    #cellSize(item: LayoutItem, id: string, cells: Map<string, number>): number {
        const { plan } = this.layout.checker
        if (id !== '' && !isFigure(this.layout.typeOf(id))) return 1
        const own = partOf(item.cells, id)
        if (own) return this.#formulaSize(own, id)
        const derived = plan.derived.has(id) ? plan.byId.get(id)?.column.formula : undefined
        if (derived) return this.#derivedSize(item, derived, cells)
        return item.formula ? this.#formulaSize(item.formula, id) : 1
    }

    #formulaSize(node: SpecNode, id: string): number {
        const parts = [...(node.args ?? []), node.where, this.layout.checker.plan.lookups.get(node)]
        let size = 1 + (this.#rows.get(node.subtotal ?? '')?.get(id) ?? 0)
        for (const part of parts) if (part) size += this.#formulaSize(part, id)
        return size
    }

    #derivedSize(item: LayoutItem, node: SpecNode, cells: Map<string, number>): number {
        if (node.col) return this.#cell(item, node.col, cells)
        const args = node.args ?? []
        return args.reduce((sum, arg) => sum + this.#derivedSize(item, arg, cells), 1)
    }
}
