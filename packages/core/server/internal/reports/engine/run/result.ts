import {
    type CellPlan,
    type LabelPlan,
    OPEN,
    type PagePlan,
    ROW_ID,
    type TotalsPlan,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import type { Code } from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    firstLabel,
    type RowLabel,
    recordLabel,
    typedLabel,
} from '@tinycld/core/server/internal/reports/engine/run/labels'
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
    readonly currencyOf: (source: SourceDefinition) => string
}

const cellValue = (value: CellValue, type: ResultType | undefined) =>
    type === 'bool' && value !== null ? Boolean(value) : value

export const shownCells = ({ page, left }: Shape) =>
    page.cells.filter(({ plan: { column } }) => !column.hidden && !left.has(column.id))

function columnLabel({ column, path }: ColumnPlan): string {
    if (column.label) return column.label
    if (!path) return column.id
    return path.endsAtLink ? (path.hops.at(-1)?.link.label ?? column.id) : path.field.label
}

const PERCENTS = ['percentOfParent', 'percentOfTotal', 'percentOfSection']

export function resultColumn(shape: Shape, cell: CellPlan): ResultColumn {
    const { plan, label, code, options } = cell
    const { id, aggregate, format, formula, writeIn } = plan.column
    const totalType = shape.plan.levelTypes.get(id)
    const type = cell.type || totalType || 'text'
    const heading = shape.headings.get(id)
    const isPercent = PERCENTS.includes(formula?.op ?? '')
    const currency = code && 'source' in code ? shape.currencyOf(code.source) : ''
    return {
        id,
        label: columnLabel(plan),
        type,
        ...(aggregate && totalType && totalType !== type && { totalType }),
        ...(aggregate && { aggregate }),
        ...(format && { format }),
        ...(isPercent && formula?.scale !== undefined && { scale: formula.scale }),
        ...(options && { options: [...options] }),
        ...(currency && { currency }),
        ...(code && 'id' in code && { currencyCell: `${id}@currency` }),
        ...(label && { labelCell: `${id}@label`, labelType: label.type || 'text' }),
        ...(label?.type === 'money' && { labelCurrencyCell: `${id}@labelCurrency` }),
        ...(writeIn ? { writeIn: true } : { sortable: true }),
        ...(plan.blankReadLevel > 0 && { blankAbove: true }),
        ...(heading && { heading }),
    }
}

function codeText(shape: Shape, code: Code | undefined, name: string | undefined, row: RawRow) {
    if (name) return row[name] ?? null
    return code && 'source' in code ? shape.currencyOf(code.source) || null : null
}

/** The label of a record in a cell. */
function linkedLabel(label: LabelPlan, id: CellValue | undefined, row: RawRow): CellValue {
    const shown = recordLabel(
        id !== null && id !== undefined,
        row[label.value] ?? null,
        label.options
    )
    // "(no name)" is a text also where the labels are no texts
    return typeof shown === 'number' ? cellValue(shown, label.type) : shown
}

function detailCells(shape: Shape, row: RawRow): ResultRow['cells'] {
    const cells: ResultRow['cells'] = {}
    for (const { plan, type, value: name, codeName, label, tone } of shownCells(shape)) {
        const { column } = plan
        const { id } = column
        if (column.detail === 'blank') continue
        const value = cellValue(row[name] ?? null, type)
        cells[id] = value
        if (codeName) cells[`${id}@currency`] = row[codeName] ?? null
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

/** The column whose cell the label of a detail row repeats. */
const repeatedColumn = (node: SpecNode) =>
    node.col && Object.keys(node).length === 1 ? node.col : undefined

const textOf = (value: CellValue | undefined) => String(value ?? '')

interface LabelOfRow {
    readonly label: RowLabel
    readonly column?: string
}

function detailLabel(shape: Shape, plan: LabelPlan, node: SpecNode, row: RawRow): LabelOfRow {
    const { id, value, options, code, codeName, type } = plan
    const raw = row[value] ?? null
    const ownValue = options?.length ? firstLabel(raw, type, options) : raw
    const shown = id ? linkedLabel(plan, row[id], row) : ownValue
    const currency = textOf(codeText(shape, code, codeName, row))
    return { label: typedLabel(shown, type, currency), column: repeatedColumn(node) }
}

function labelOfRow(shape: Shape, row: RawRow): LabelOfRow {
    const { page, plan } = shape
    const node = plan.spec.detail?.label
    if (page.label && node) return detailLabel(shape, page.label, node, row)
    const [first] = page.cells
    if (!first) return { label: { label: '' } }
    const { label, type, options, value } = first
    const column = first.plan.column.id
    if (!label) return { label: { label: firstLabel(row[value] ?? null, type, options) }, column }
    const currency = textOf(codeText(shape, label.code, label.codeName, row))
    const shown = linkedLabel(label, row[value], row)
    return { label: typedLabel(shown, label.type, currency), column }
}

const OPEN_PATH = /^[A-Za-z0-9_/-]+$/

/** A detail row opens only a page of the package of its report. */
export function openPath(slug: string, value: string): string | undefined {
    const rest = value.startsWith(`${slug}/`) ? value.slice(slug.length + 1) : ''
    const isPath = OPEN_PATH.test(value) && !value.includes('//') && !value.endsWith('/')
    return rest && isPath ? value : undefined
}

export function detailRow(shape: Shape, row: RawRow): ResultRow {
    const cells = detailCells(shape, row)
    const { label, column } = labelOfRow(shape, row)
    const blank = column === undefined ? undefined : cells[`${column}@blank`]
    const [slug = ''] = shape.plan.base.key.split('.')
    const open = openPath(slug, textOf(row[OPEN]))
    return {
        id: `d:${textOf(row[ROW_ID])}`,
        kind: 'detail',
        depth: 0,
        ...label,
        ...(typeof blank === 'string' && { label: blank }),
        ...(column && { labelColumn: column }),
        ...(open && { open }),
        cells,
    }
}

export function totalRow(shape: Shape, totals: TotalsPlan, row: RawRow): ResultRow {
    const cells: ResultRow['cells'] = {}
    const currencies = totals.names.map(name => row[name] ?? null)
    for (const { plan, code, label } of shownCells(shape)) {
        const { id, writeIn } = plan.column
        if (writeIn) continue
        const name = totals.totals.get(id)
        const type = shape.plan.levelTypes.get(id)
        cells[id] = cellValue(name ? (row[name] ?? null) : null, type)
        if (code && 'id' in code && type === 'money') {
            const index = totals.currencies.findIndex(currency => currency.id === code.id)
            cells[`${id}@currency`] = currencies[index] ?? null
        }
        if (label) cells[`${id}@label`] = null
        if (label?.type === 'money') cells[`${id}@labelCurrency`] = null
    }
    const id = currencies.length > 0 ? `total:${JSON.stringify(currencies)}` : 'total'
    return { id, kind: 'total', depth: 0, label: 'Total', cells }
}

/** The totals of no rows. No row gives them a currency, so the sources of the amounts do. */
export function emptyTotals({ plan, currencyOf }: Shape, totals: TotalsPlan): RawRow {
    const row: Record<string, CellValue> = {}
    for (const [i, { of }] of totals.currencies.entries()) {
        const name = totals.names[i]
        if (name) row[name] = (of && currencyOf(of)) || null
    }
    for (const [id, name] of totals.totals) {
        const aggregate = plan.byId.get(id)?.column.aggregate
        const isCount = aggregate === 'count' || aggregate === 'countDistinct'
        row[name] = aggregate === 'sum' || isCount ? 0 : null
    }
    return row
}

/** The columns whose totals are apart for two currencies or more. */
export function mixedColumns(shape: Shape, totals: TotalsPlan, rows: readonly RawRow[]): string[] {
    const isMixed = (id: string) => {
        const name = totals.names[totals.currencies.findIndex(currency => currency.id === id)]
        const seen = new Set(rows.map(row => (name ? row[name] : null)))
        seen.delete(null)
        return seen.size > 1
    }
    return shownCells(shape).flatMap(({ plan, code }) =>
        code && 'id' in code && isMixed(code.id) ? [plan.column.id] : []
    )
}
