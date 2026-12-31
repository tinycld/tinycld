import {
    type CellPlan,
    type LabelPlan,
    OPEN,
    type PagePlan,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { currencyName } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import type { WholePlan } from '@tinycld/core/server/internal/reports/engine/compile/levels'
import type { Whole } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { ROW_ID } from '@tinycld/core/server/internal/reports/engine/compile/select'
import type { Code } from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { RunDrills } from '@tinycld/core/server/internal/reports/engine/run/drill'
import {
    firstLabel,
    type RowLabel,
    recordLabel,
    typedLabel,
} from '@tinycld/core/server/internal/reports/engine/run/labels'
import type { PivotColumns } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import type {
    ColumnPlan,
    Plan,
    ResultType,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import type {
    CellValue,
    ResultColumn,
    ResultRow,
} from '@tinycld/core/shared/internal/reports/types'

/** A row of a statement. */
export type RawRow = Readonly<Record<string, CellValue>>
export type Heading = NonNullable<ResultColumn['heading']>

/** What the parts of the result need of the run. */
export interface Shape {
    readonly plan: Plan
    readonly page: PagePlan
    /** The columns that `showWhen` leaves out of this run. */
    readonly left: ReadonlySet<string>
    readonly headings: ReadonlyMap<string, Heading>
    /** The columns whose amounts have a currency of their own on some row above the detail rows. */
    readonly carried: ReadonlySet<string>
    /** The ids of the currencies that the totals are apart for. */
    readonly currencies: readonly string[]
    readonly currencyOf: (source: SourceDefinition) => string
    readonly pivot?: PivotColumns
    readonly drills?: RunDrills
    /** The cells of the child rows of each level. */
    readonly children?: readonly (readonly CellPlan[])[]
}

type Currencies = Pick<Shape, 'currencyOf'>

/** The figures of the whole report, from the rows of its totals. */
export const wholesOf = (
    wholes: readonly WholePlan[],
    currencies: number,
    totals: readonly RawRow[]
): ReadonlyMap<string, Whole> =>
    new Map(
        wholes.map(({ key, name, mixed }) => {
            const figures = totals.map(row => {
                const codes = Array.from({ length: currencies }, (_, i) => {
                    const code = row[currencyName(i)] ?? null
                    return code === null ? null : String(code)
                })
                const sum = row[name] ?? null
                const isMixed = mixed !== undefined && Boolean(row[mixed])
                return { codes, sum: sum === null ? null : Number(sum), isMixed }
            })
            return [key, figures]
        })
    )

export const cellValue = (value: CellValue, type: ResultType | undefined) =>
    type === 'bool' && value !== null ? Boolean(value) : value

const FIGURES: readonly (ResultType | undefined)[] = ['number', 'money', 'percent']

/** The column is blank on the detail rows, and on its group it is no total: it names the group. */
export const isGroupOnly = ({ plan }: Shape, { column }: ColumnPlan) =>
    column.detail === 'blank' && !column.hidden && !FIGURES.includes(plan.levelTypes.get(column.id))

export const isShown =
    ({ left }: Pick<Shape, 'left'>) =>
    ({ plan: { column } }: CellPlan) =>
        !column.hidden && !left.has(column.id)

const cellsOfShape = new WeakMap<Shape, readonly CellPlan[]>()

/** Each row needs them, so they are made one time. */
export function shownCells(shape: Shape): readonly CellPlan[] {
    const known = cellsOfShape.get(shape)
    if (known) return known
    const cells = shape.page.cells.filter(isShown(shape))
    cellsOfShape.set(shape, cells)
    return cells
}

function columnLabel({ column, path }: ColumnPlan): string {
    if (column.label) return column.label
    if (!path) return column.id
    return path.endsAtLink ? (path.hops.at(-1)?.link.label ?? column.id) : path.field.label
}

const PERCENTS = ['percentOfParent', 'percentOfTotal', 'percentOfSection']

/** No row sorts by a value that reads the rows before it. The first column sorts by the label of the rows. */
function canSort(
    { plan: { columns }, page, pivot }: Shape,
    { plan, isRunning }: CellPlan
): boolean {
    if (plan.column.writeIn || pivot) return false
    if (plan === columns[0] && page.label) return !page.isLabelRunning
    return plan.nest === 0 && !isRunning
}

/** How the figures of a column show, also in the columns of a pivot that split it. */
function figures(shape: Shape, { plan, code }: CellPlan) {
    const { id, aggregate, format, formula } = plan.column
    const isPercent = PERCENTS.includes(formula?.op ?? '')
    const hasOwnCode = (code && 'id' in code) || shape.carried.has(id)
    const currency = code && 'source' in code && !hasOwnCode ? shape.currencyOf(code.source) : ''
    return {
        ...(aggregate && { aggregate }),
        ...(format && { format }),
        ...(isPercent && formula?.scale !== undefined && { scale: formula.scale }),
        ...(currency && { currency }),
        ...(hasOwnCode && { currencyCell: `${id}@currency` }),
    }
}

/** The id of a column of a pivot, and of its cells. */
export const pivotId = (cell: ColumnPlan, index: number) => `${cell.column.id}.p${index}`

function pivotColumns(shape: Shape, cell: CellPlan): ResultColumn[] {
    const { columns = [] } = shape.pivot ?? {}
    const { id } = cell.plan.column
    const drill = shape.drills?.inPivot.has(id) && shape.drills.targets.get(id)
    return columns.map(({ key, label: { label, ...typed } }, i) => ({
        id: pivotId(cell.plan, i),
        label,
        type: shape.plan.levelTypes.get(id) || 'text',
        ...figures(shape, cell),
        ...(drill && { drill }),
        pivot: { cell: id, key, ...typed },
    }))
}

/** The columns in their order. `apart`: those whose totals are apart for more than one currency. */
export function resultColumns(shape: Shape, apart: readonly string[]): ResultColumn[] {
    const { pivot, page, children = [], plan } = shape
    const placeOf = ({ plan: column }: CellPlan) => plan.columns.indexOf(column)
    const cells = [...page.cells, ...children.flat()]
        .filter(isShown(shape))
        .sort((a, b) => placeOf(a) - placeOf(b))
    const mark = (id: string) => apart.includes(id) && { mixedCurrency: true }
    const columns = cells.map(cell => {
        const own = { ...resultColumn(shape, cell), ...mark(cell.plan.column.id) }
        return { cell, own }
    })
    const cell = cells.find(one => one.plan === pivot?.plan.cell)
    if (!pivot || !cell) return columns.map(({ own }) => own)
    const added = pivotColumns(shape, cell).map(one => ({ ...one, ...mark(cell.plan.column.id) }))
    // The total of a pivot can come after the columns that it is the total of
    if (pivot.plan.pivot.order !== 'spec') return [...columns.map(({ own }) => own), ...added]
    return columns.flatMap(one => (one.cell === cell ? [...added, one.own] : [one.own]))
}

function resultColumn(shape: Shape, cell: CellPlan): ResultColumn {
    const { plan, label, options } = cell
    const { id, aggregate, writeIn } = plan.column
    const totalType = shape.plan.levelTypes.get(id)
    const type = cell.type || totalType || 'text'
    const heading = shape.headings.get(id)
    const drill = shape.drills?.targets.get(id)
    return {
        id,
        label: columnLabel(plan),
        type,
        ...figures(shape, cell),
        ...(drill && { drill }),
        ...(aggregate && totalType && totalType !== type && { totalType }),
        ...(options && { options: [...options] }),
        ...(label && { labelCell: `${id}@label`, labelType: label.type || 'text' }),
        ...(label?.type === 'money' && { labelCurrencyCell: `${id}@labelCurrency` }),
        ...(writeIn && { writeIn: true }),
        ...(canSort(shape, cell) && { sortable: true }),
        ...(plan.blankReadLevel > 0 && { blankAbove: true }),
        ...(isGroupOnly(shape, plan) && { groupOnly: true }),
        ...(heading && { heading }),
    }
}

/** The currency of an amount: the one in the row, or that of its source. */
export function codeText(
    shape: Currencies,
    code: Code | undefined,
    name: string | undefined,
    row: RawRow
): CellValue {
    if (name) return row[name] ?? null
    return code && 'source' in code ? shape.currencyOf(code.source) || null : null
}

interface Amount extends Pick<CellPlan, 'code' | 'codeName' | 'mixed'> {
    readonly id: string
    /** The currency of the column on the detail rows. */
    readonly shown?: Code
}

/** The currency of an amount, in a column whose rows can have their own. A cell that is blank for its currencies has none. */
export function addCode(shape: Shape, cells: ResultRow['cells'], amount: Amount, row: RawRow) {
    const { id, code, codeName, mixed, shown = code } = amount
    const hasCell = shape.carried.has(id) || (shown && 'id' in shown)
    if (!hasCell || (mixed && row[mixed])) return
    const name = `${id}@currency`
    const own = codeName ? (row[codeName] ?? null) : null
    if (own !== null) cells[name] = own
    else if (shown && 'source' in shown) cells[name] = shape.currencyOf(shown.source) || null
    else if (shown && shape.currencies.includes(shown.id)) {
        // A cell with no value has the currency of the totals that it is among
        cells[name] = row[currencyName(shape.currencies.indexOf(shown.id))] ?? null
    }
}

/** The label of a record in a cell. */
export function linkedLabel(label: LabelPlan, id: CellValue | undefined, row: RawRow): CellValue {
    const shown = recordLabel(
        id !== null && id !== undefined,
        row[label.value] ?? null,
        label.options
    )
    // "(no name)" is a text also where the labels are no texts
    return typeof shown === 'number' ? cellValue(shown, label.type) : shown
}

/** The columns with no value in a row because it would add amounts of two currencies. */
export const blankColumns = (shape: Shape, row: RawRow): string[] =>
    shownCells(shape).flatMap(({ mixed, plan }) => (mixed && row[mixed] ? [plan.column.id] : []))

export function detailCells(
    shape: Shape,
    row: RawRow,
    shown: readonly CellPlan[]
): ResultRow['cells'] {
    const cells: ResultRow['cells'] = {}
    for (const cell of shown) {
        const { plan, type, value: name, code, codeName, mixed, label, tone } = cell
        const { column } = plan
        const { id } = column
        if (column.detail === 'blank') continue
        const value = cellValue(row[name] ?? null, type)
        cells[id] = value
        if (type === 'money') addCode(shape, cells, { id, code, codeName, mixed, shown: code }, row)
        if (label) cells[`${id}@label`] = linkedLabel(label, row[name], row)
        if (label?.type === 'money') {
            cells[`${id}@labelCurrency`] = codeText(shape, label.code, label.codeName, row)
        }
        if (tone && row[tone] && column.tone) cells[`${id}@tone`] = column.tone.tone
        if (value === null && column.blankText !== undefined) {
            cells[`${id}@blank`] = column.blankText
        }
    }
    return cells
}

/** The cells of the columns of child rows on a row above them: they have no value there. */
export function noChildCells(
    shape: Shape,
    hasCell: (cell: CellPlan) => boolean = () => true
): ResultRow['cells'] {
    if (!shape.children?.length) return {}
    const shown = shape.children.flat().filter(isShown(shape)).filter(hasCell)
    return Object.fromEntries(
        shown.flatMap(({ plan: { column }, label }) => [
            [column.id, null],
            ...(label ? [[`${column.id}@label`, null]] : []),
            ...(label?.type === 'money' ? [[`${column.id}@labelCurrency`, null]] : []),
        ])
    )
}

/** The column whose cell the label of a detail row repeats. */
const repeatedColumn = (node: SpecNode) =>
    node.col && Object.keys(node).length === 1 ? node.col : undefined

const textOf = (value: CellValue | undefined) => String(value ?? '')

/** The label of a row, and the column whose cell it repeats. */
type LabelOfRow = RowLabel & Pick<ResultRow, 'labelColumn'>

/** The blank text of the cell is the label too. */
const withBlankText = (label: RowLabel, column: string, cells: ResultRow['cells']): LabelOfRow => {
    const blank = cells[`${column}@blank`]
    return { ...label, ...(typeof blank === 'string' && { label: blank }), labelColumn: column }
}

/** The label that a formula or a record gives to a row. */
export function labelOfPlan(shape: Currencies, plan: LabelPlan, row: RawRow): RowLabel {
    const { id, value, options, code, codeName, type } = plan
    const raw = row[value] ?? null
    const ownValue = options?.length ? firstLabel(raw, type, options) : raw
    const shown = id ? linkedLabel(plan, row[id], row) : ownValue
    const currency = textOf(codeText(shape, code, codeName, row))
    return typedLabel(shown, type, currency)
}

export function labelOfCell(
    shape: Shape,
    { plan, label, type, options, value }: CellPlan,
    row: RawRow,
    cells: ResultRow['cells']
): LabelOfRow {
    const { id } = plan.column
    const own = row[value] ?? null
    if (!label) return withBlankText({ label: firstLabel(own, type, options) }, id, cells)
    const currency = textOf(codeText(shape, label.code, label.codeName, row))
    return withBlankText(typedLabel(linkedLabel(label, own, row), label.type, currency), id, cells)
}

function labelOfRow(shape: Shape, row: RawRow, cells: ResultRow['cells']): LabelOfRow {
    const { page, plan } = shape
    const node = plan.spec.detail?.label
    if (page.label && node) {
        const label = labelOfPlan(shape, page.label, row)
        const column = repeatedColumn(node)
        return column ? withBlankText(label, column, cells) : label
    }
    const [first] = page.cells
    return first ? labelOfCell(shape, first, row, cells) : { label: '' }
}

const OPEN_PATH = /^[A-Za-z0-9_/-]+$/

/** A detail row opens only a page of the package of its report. */
export function openPath(slug: string, value: string): string | undefined {
    const rest = value.startsWith(`${slug}/`) ? value.slice(slug.length + 1) : ''
    const isPath = OPEN_PATH.test(value) && !value.includes('//') && !value.endsWith('/')
    return rest && isPath ? value : undefined
}

/** `place`: its depth, and the id of the group that it is in. */
export function detailRow(
    shape: Shape,
    row: RawRow,
    place: Pick<ResultRow, 'depth' | 'section'> = { depth: 0 }
): ResultRow {
    const above = noChildCells(shape, ({ plan }) => plan.column.detail !== 'blank')
    const cells = { ...above, ...detailCells(shape, row, shownCells(shape)) }
    const [slug = ''] = shape.plan.base.key.split('.')
    const open = openPath(slug, textOf(row[OPEN]))
    return {
        id: `d:${textOf(row[ROW_ID])}`,
        kind: 'detail',
        ...place,
        ...labelOfRow(shape, row, cells),
        ...(open && { open }),
        cells,
    }
}
