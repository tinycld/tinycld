import {
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { type CellPlan, LEAF } from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    groupKeyOf,
    LEVEL,
    PLACE,
    PLACES,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import { currencyName, keyName } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    type ComputedPlan,
    EMPTY_SECTION,
    sectionTotal,
} from '@tinycld/core/server/internal/reports/engine/compile/layout'
import type {
    DrillCells,
    LevelCell,
    LevelPlan,
    PivotCell,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import { drillCells } from '@tinycld/core/server/internal/reports/engine/run/drill'
import {
    BLANK,
    firstLabel,
    plainText,
    type RowLabel,
} from '@tinycld/core/server/internal/reports/engine/run/labels'
import {
    type LayoutRows,
    sectionKeyOf,
} from '@tinycld/core/server/internal/reports/engine/run/layout'
import {
    type ChildRows,
    childrenOf,
    NO_CHILDREN,
} from '@tinycld/core/server/internal/reports/engine/run/nest'
import {
    addCode,
    blankColumns,
    cellValue,
    codeText,
    detailRow,
    isGroupOnly,
    labelOfPlan,
    linkedLabel,
    noChildCells,
    pivotId,
    type RawRow,
    type Shape,
    shownCells,
} from '@tinycld/core/server/internal/reports/engine/run/result'
import { percentOfSection } from '@tinycld/core/server/internal/reports/engine/run/section-percent'
import type { ColumnPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import {
    LABEL_VALUE_TOKEN,
    type ReportSpec,
    type SpecGroup,
} from '@tinycld/core/shared/internal/reports/definition/schema'
import type { CellValue, FieldType, ResultRow } from '@tinycld/core/shared/internal/reports/types'

// Makes the rows of the result from the rows of the levels and the detail rows. SQL gives both in the order of the report:
// here they only take their places.

/** The value of the run that the label of an opening row names. */
export interface OpeningValue {
    readonly value: CellValue
    readonly type: FieldType
}

export interface GroupedShape extends Shape {
    /** The total of the report, then its groups from the outside. */
    readonly levels: readonly LevelPlan[]
    /** By the level. */
    readonly openings: ReadonlyMap<number, OpeningValue>
    /** The level has groups that no row of the report is in. */
    readonly isFilled: (level: number) => boolean
    readonly isOpen: (key: GroupKey, level: number) => boolean
    readonly layout?: LayoutRows
}

export interface LevelRows {
    /** The rows of all levels, each parent before its children, then the totals. */
    readonly levels: readonly RawRow[]
    /** The detail rows of the open groups. */
    readonly details: readonly RawRow[]
    /** The open groups that `details` has the rows of. */
    readonly leaves: readonly GroupKey[]
    /** The rows under the detail rows. */
    readonly children?: ChildRows
    /** The report has no place for some of the first groups. */
    readonly isCut?: boolean
}

/** A row of the result with the rows that it is made of. */
export interface Entry {
    readonly row: ResultRow
    /** The rows of its group and of those around it, from the outside. */
    readonly trail: readonly RawRow[]
    readonly detail?: RawRow
    /** A page before had it. */
    readonly isPast: boolean
    /** The columns with no value because it would add amounts of two currencies. */
    readonly mixed: readonly string[]
}

const isTrue = (value: CellValue | undefined) => Boolean(value)

export const groupId = (key: GroupKey) => `g:${keyText(key)}`

export const totalId = (currencies: GroupKey) =>
    currencies.length > 0 ? `total:${keyText(currencies)}` : 'total'

interface Parent {
    readonly key: GroupKey
    readonly depth: number
    readonly section?: string
    readonly trail: readonly RawRow[]
}

type LayoutItem = NonNullable<ReportSpec['layout']>[number]

/** The cells of one row above the detail rows, and the row of the statement that has their values. */
interface RowValues {
    readonly cells: readonly LevelCell[]
    readonly rest: readonly LevelCell[]
    readonly pivot: readonly PivotCell[]
    /** A computed row opens no other report. */
    readonly drills?: readonly DrillCells[]
    readonly origin: RawRow
}

/** A group in its place in the layout. */
interface Section {
    readonly title: string
    /** Its computed rows. */
    readonly within: readonly LayoutItem[]
    readonly values: RowValues
}

type Figure = Pick<LevelCell, 'plan' | 'value'>

interface Figures {
    readonly cells: readonly Figure[]
    readonly rest?: readonly Figure[]
    readonly origin: RawRow
}

/** The figure of a column on a row, also of a hidden one. */
function figureOf({ cells, rest = [], origin }: Figures, column: ColumnPlan): CellValue {
    const cell = [...cells, ...rest].find(({ plan }) => plan === column)
    return cell ? (origin[cell.value] ?? null) : null
}

/** The values of one computed row. Not the whole block: it has those of all of them, and each entry keeps its row. */
function valuesOf({ cells, rest, pivot }: ComputedPlan, block: RawRow): RawRow {
    const names = [
        ...[...cells, ...rest].flatMap(({ value, codeName, mixed }) => [value, codeName, mixed]),
        ...pivot.flatMap(({ value, mixed }) => [value, mixed]),
    ]
    return Object.fromEntries(
        names.flatMap(name => (name === undefined ? [] : [[name, block[name] ?? null]]))
    )
}

/** The rows of the levels, where the assembly finds the groups inside a group. */
export interface LevelSource {
    readonly totals: readonly RawRow[]
    /** The groups of the level below, in their order. */
    under(parent: GroupKey): Iterable<RawRow>
}

/** The place of the detail rows of an open group. */
export interface OpenGroup {
    readonly key: GroupKey
    readonly place: Pick<ResultRow, 'depth' | 'section'>
    readonly trail: readonly RawRow[]
}

/** Makes the rows of the result in their order, one at a time. The caller has the detail rows. */
export class Assembly {
    readonly #cells: ReadonlyMap<string, CellPlan>
    readonly #groupOnly: readonly ColumnPlan[]
    /** The totals of the sections that a percent divides by, in the currency of the rows that are made now. */
    readonly #bases = new Map<string, CellValue>()

    constructor(
        readonly shape: GroupedShape,
        readonly rows: LevelSource,
        readonly isCut = false
    ) {
        const shown = shownCells(shape)
        this.#cells = new Map(shown.map(cell => [cell.plan.column.id, cell]))
        this.#groupOnly = shown.map(({ plan }) => plan).filter(plan => isGroupOnly(shape, plan))
    }

    #key(row: RawRow, level: number) {
        return groupKeyOf(row, level, this.shape.currencies.length)
    }

    *items(): Generator<Entry | OpenGroup> {
        const { plan } = this.shape
        const codes = this.rows.totals.map(row => ({ row, key: this.#key(row, 0) }))
        codes.sort((a, b) => (keyText(a.key) < keyText(b.key) ? -1 : 1))
        for (const { row, key } of codes) {
            if (plan.spec.layout) {
                yield* this.#layout(row, key, plan.spec.layout)
                continue
            }
            yield* this.#children({ key, depth: 0, trail: [] }, 1)
            if (plan.spec.noTotal) continue
            const values = this.#levelValues(0, row)
            const total: ResultRow = {
                id: totalId(key),
                kind: 'total',
                depth: 0,
                label: 'Total',
                cells: this.#cellsOf(values),
            }
            yield this.#entry(total, values, { trail: [] })
        }
    }

    #entry(
        row: ResultRow,
        { cells, origin }: Pick<RowValues, 'cells' | 'origin'>,
        { trail, isPast = false }: Pick<Entry, 'trail'> & { isPast?: boolean }
    ): Entry {
        // A cell of a pivot is blank only where the total of its row is blank too
        const mixed = cells.flatMap(cell =>
            cell.mixed && isTrue(origin[cell.mixed]) ? [cell.plan.column.id] : []
        )
        return { row, trail, isPast, mixed }
    }

    // The layout

    /** The sections and the computed rows in one currency. A group that no section names is left out. */
    *#layout(
        total: RawRow,
        codes: GroupKey,
        layout: readonly LayoutItem[]
    ): Generator<Entry | OpenGroup> {
        const { plan } = this.shape
        const [first] = plan.groups
        if (!first) throw new Error('a layout has a group')
        const named = new Set(
            layout.flatMap(({ section, key }) =>
                section ? [keyText(sectionKeyOf(key, total, codes.length))] : []
            )
        )
        const groups = new Map<string, RawRow>()
        for (const row of this.rows.under(codes)) {
            const key = keyText(this.#key(row, 1))
            if (named.has(key)) groups.set(key, row)
        }
        // One at a time: a layout can have hundreds of sections, and each has a cell for each column
        const sectionOf = (item: LayoutItem) => {
            const key = sectionKeyOf(item.key, total, codes.length)
            return this.#section(item, key, codes, groups.get(keyText(key)))
        }
        this.#bases.clear()
        for (const [id, { of, section }] of plan.percents) {
            const item = layout.find(one => one.section === section)
            this.#bases.set(id, item ? figureOf(sectionOf(item).values, of) : null)
        }
        for (const item of layout) {
            const parent = { key: codes, depth: 0, trail: [] }
            if (item.section) {
                const section = sectionOf(item)
                yield* this.#group(parent, section.values.origin, 1, first.group, section)
            } else if (!item.within) yield this.#computed(item, parent)
        }
    }

    /** `row`: that of its group, when there is one. */
    #section(item: LayoutItem, key: GroupKey, codes: GroupKey, row: RawRow | undefined): Section {
        const { levels, layout } = this.shape
        const [, level] = levels
        const { section = '', title = '' } = item
        const within = (this.shape.plan.spec.layout ?? []).filter(one => one.within === section)
        // A section that has no place in the report can have rows, so it is no empty one
        const empty = row || this.isCut ? undefined : layout?.plans.get(EMPTY_SECTION)
        const sums = layout?.plans.get(sectionTotal(section)) ?? empty
        const names = [keyName(0), ...codes.map((_, i) => currencyName(i))]
        const own = row ?? Object.fromEntries(names.map((name, i) => [name, key[i] ?? null]))
        const block = sums && layout?.blocks.get(keyText(codes))
        const origin = { ...(sums && block && valuesOf(sums, block)), ...own }
        const { cells = [], rest = [], pivot = [] } = level ?? {}
        const isOwn = ({ plan }: LevelCell) => !sums?.cells.some(cell => cell.plan === plan)
        const isPercent = ({ plan }: LevelCell) => this.shape.plan.percents.has(plan.column.id)
        const toneOf = (plan: ColumnPlan) => cells.find(cell => cell.plan === plan)?.tone
        const values: RowValues = {
            origin,
            cells: [
                ...cells.filter(cell => (row ? isOwn(cell) : sums && isPercent(cell))),
                ...(sums?.cells ?? [])
                    .filter(({ plan }) => plan.blankReadLevel <= 1)
                    .map(cell => ({ ...cell, tone: toneOf(cell.plan) })),
            ],
            rest: [...(sums?.rest ?? []), ...rest],
            pivot: sums ? sums.pivot : pivot,
            // Without cells it has no figure
            drills: row || sums ? level?.drills : undefined,
        }
        return { title, within, values }
    }

    #computed({ row = '', label = '' }: LayoutItem, { key, trail, depth, section }: Parent) {
        const codes = this.#codesOf(key)
        const { cells = [], rest = [], pivot = [] } = this.shape.layout?.plans.get(row) ?? {}
        const origin = this.shape.layout?.blocks.get(keyText(codes)) ?? {}
        const known = new Map(cells.map(cell => [cell.plan, cell]))
        const isPercent = ({ column }: ColumnPlan) => this.shape.plan.percents.has(column.id)
        const all = [...this.#cells.values()].flatMap(({ plan }) => {
            const cell = known.get(plan) ?? { plan, value: '' }
            const isBlank = plan.blankReadLevel > 0 && (origin[cell.value] ?? null) === null
            return plan.column.writeIn || (isBlank && !isPercent(plan)) ? [] : [cell]
        })
        const values = { origin, cells: all, rest, pivot }
        const computed: ResultRow = {
            id: `c:${row}${codes.length > 0 ? `:${keyText(codes)}` : ''}`,
            kind: 'computed',
            depth,
            label,
            ...(section && { section }),
            cells: this.#cellsOf(values),
        }
        return this.#entry(computed, values, { trail })
    }

    /** The currencies in the key of a group. */
    #codesOf(key: GroupKey) {
        return key.slice(key.length - this.shape.currencies.length)
    }

    // The groups

    *#children(parent: Parent, level: number): Generator<Entry | OpenGroup> {
        for (const row of this.rows.under(parent.key)) yield* this.#child(parent, row, level)
    }

    *#child(parent: Parent, row: RawRow, level: number): Generator<Entry | OpenGroup> {
        const { group } = this.shape.plan.groups[level - 1] ?? {}
        const isBlank = group?.blank === 'skip' && (row[keyName(level - 1)] ?? null) === null
        // The rows below take the place of this one
        if (isBlank || isTrue(row.inl)) {
            const key = this.#key(row, level)
            const trail = [...parent.trail, row]
            yield* this.#children({ ...parent, key, trail }, level + 1)
        } else if (group) yield* this.#group(parent, row, level, group)
    }

    /**
     * The items of one group row, for an assembly whose `rows` has no groups. Their number, their kinds and their
     * currencies are the same for each group row of a class, in a report with no layout.
     */
    *ownItems(row: RawRow, level: number): Generator<Entry | OpenGroup> {
        yield* this.#child({ key: [], depth: 0, trail: [] }, row, level)
    }

    #canOpen(row: RawRow, level: number, { opening }: SpecGroup, inLayout?: Section) {
        // A group with an opening row shows it, also with no row under it
        if (opening) return true
        // The figure of a section has the computed rows inside it, so the reader can see them
        if (inLayout && inLayout.within.length > 0) return true
        // The rows of the last group of a pivot are in its columns
        if (this.shape.pivot && level === this.shape.plan.groups.length) return false
        if (Number(row.cnt) === 0 && !this.shape.isFilled(level + 1)) return false
        return row.kid === undefined || row.kid === null || Number(row.kid) > 0
    }

    /** `inLayout`: the group is a section. */
    *#group(
        parent: Parent,
        origin: RawRow,
        level: number,
        group: SpecGroup,
        inLayout?: Section
    ): Generator<Entry | OpenGroup> {
        const { shape } = this
        const key = this.#key(origin, level)
        const id = groupId(key)
        const canExpand = this.#canOpen(origin, level, group, inLayout)
        const expanded = canExpand && shape.isOpen(key, level)
        const label = inLayout ? { label: inLayout.title } : this.#label(origin, level)
        const values = inLayout?.values ?? this.#levelValues(level, origin)
        const cells = this.#cellsOf(values)
        const { depth, section } = parent
        const place = { depth, level, groupKey: [...key] }
        const trail = [...parent.trail, origin]
        const isPast = origin[PLACE] === PLACES.around
        const own: ResultRow = {
            id,
            kind: 'group',
            ...place,
            ...label,
            ...(section && { section }),
            ...(expanded && { expanded }),
            ...(canExpand && { canExpand }),
            ...(isTrue(origin.mut) && { muted: true }),
            cells: this.#groupCells(cells),
        }
        yield this.#entry(own, values, { trail, isPast })
        if (expanded && group.opening) {
            const opening: ResultRow = {
                id: `opening:${keyText(key)}`,
                kind: 'opening',
                depth: depth + 1,
                section: id,
                groupKey: [...key],
                ...this.#openingLabel(level, group.opening.label),
                cells: this.#openingCells(level, origin),
            }
            const openingValues = { cells: shape.levels[level]?.opening ?? [], origin }
            yield this.#entry(opening, openingValues, { trail, isPast })
        }
        const inside = { key, depth: depth + 1, section: id, trail }
        if (expanded && level < shape.plan.groups.length) yield* this.#children(inside, level + 1)
        else if (expanded) yield { key, place: { depth: depth + 1, section: id }, trail }
        if (expanded) for (const item of inLayout?.within ?? []) yield this.#computed(item, inside)
        // A closed group of a layout has its total too
        const hasTotal = expanded || shape.plan.spec.layout
        if (!hasTotal || !(group.subtotals || inLayout)) return
        const subtotal: ResultRow = {
            id: `s:${keyText(key)}`,
            kind: 'subtotal',
            ...place,
            ...label,
            label: `Total ${label.label}`,
            section: id,
            cells: this.#subtotalCells(cells),
        }
        yield this.#entry(subtotal, values, { trail })
    }

    /** A detail row of the open group that `items` gave last, and its child rows. */
    details({ trail, place }: OpenGroup, detail: RawRow, children?: ChildRows): Entry[] {
        const { shape } = this
        const values = { cells: shape.page.cells, origin: detail }
        const entries = detailEntries(shape, detail, children, { trail, place })
        for (const one of entries) if (one.detail) this.#addPercents(one.row.cells, values)
        return entries
    }

    // The labels

    #label(row: RawRow, level: number): RowLabel {
        const { plan, levels } = this.shape
        const { group, column } = plan.groups[level - 1] ?? {}
        const key = row[keyName(level - 1)] ?? null
        const { blankText } = column?.column ?? {}
        if (key === null && blankText !== undefined) return { label: blankText }
        const label = levels[level]?.label
        if (label) return labelOfPlan(this.shape, label, row)
        const text = plainText(key)
        if (group?.bucket) {
            return text === BLANK
                ? { label: text }
                : { label: text, labelType: group.bucket, labelValue: key }
        }
        const cell = this.shape.page.cells.find(one => one.plan === column)
        return { label: cell ? firstLabel(key, cell.type, cell.options) : text }
    }

    #openingLabel(
        level: number,
        text: string
    ): Pick<ResultRow, 'label' | 'labelTemplate' | 'labelType' | 'labelValue'> {
        const value = this.shape.openings.get(level)
        if (value) {
            const label = text.replace(LABEL_VALUE_TOKEN, () => plainText(value.value))
            return { label, labelTemplate: text, labelType: value.type, labelValue: value.value }
        }
        const at = text.indexOf(LABEL_VALUE_TOKEN)
        if (at < 0) return { label: text }
        const [before, after] = [text.slice(0, at), text.slice(at + LABEL_VALUE_TOKEN.length)]
        return {
            label: [before.replace(/ +$/, ''), after.replace(/^ +/, '')].filter(Boolean).join(' '),
        }
    }

    // The cells

    #levelValues(level: number, origin: RawRow): RowValues {
        const { cells = [], rest = [], pivot = [], drills } = this.shape.levels[level] ?? {}
        return { cells, rest, pivot, drills, origin }
    }

    /** The section is computed with the rows inside it, so no statement has its share beside the rows that it divides. */
    #addPercents(cells: ResultRow['cells'], values: Figures) {
        for (const [id, { of, scale }] of this.shape.plan.percents) {
            if (!Object.hasOwn(cells, id)) continue
            cells[id] = percentOfSection(figureOf(values, of), this.#bases.get(id) ?? null, scale)
        }
    }

    #cellsOf(values: RowValues): ResultRow['cells'] {
        const { shape } = this
        const { origin: row, pivot } = values
        const cells = noChildCells(shape)
        for (const cell of values.cells) {
            const { column } = cell.plan
            const { id } = column
            const shown = this.#cells.get(id)
            if (!shown) continue
            const type = shape.plan.levelTypes.get(id)
            cells[id] = cellValue(row[cell.value] ?? null, type)
            if (type === 'money') this.#addCode(cells, cell, shown, row)
            if (shown.label) {
                const { label } = cell
                cells[`${id}@label`] = label?.id ? linkedLabel(label, row[label.id], row) : null
                if (shown.label.type === 'money') {
                    cells[`${id}@labelCurrency`] =
                        label && (cells[`${id}@label`] ?? null) !== null
                            ? codeText(shape, label.code, label.codeName, row)
                            : null
                }
            }
            if (cell.tone && row[cell.tone] && column.tone) cells[`${id}@tone`] = column.tone.tone
        }
        const { cell } = shape.pivot?.plan ?? {}
        for (const [i, { value }] of (cell ? pivot : []).entries()) {
            if (cell) cells[pivotId(cell, i)] = row[value] ?? null
        }
        this.#addPercents(cells, values)
        const { drills } = shape
        if (drills) Object.assign(cells, drillCells(drills, values.drills ?? [], row))
        return cells
    }

    #addCode(cells: ResultRow['cells'], cell: LevelCell, shown: CellPlan, row: RawRow) {
        addCode(this.shape, cells, { ...cell, id: cell.plan.column.id, shown: shown.code }, row)
    }

    /** The cells of a group. A column that is blank on the detail rows shows its own value here. */
    #groupCells(all: ResultRow['cells']) {
        const cells = { ...all }
        for (const { column } of this.#groupOnly) {
            const { id, blankText } = column
            if (cells[id] === null && blankText !== undefined) cells[`${id}@blank`] = blankText
        }
        return cells
    }

    #subtotalCells(all: ResultRow['cells']) {
        if (this.#groupOnly.length === 0) return all
        const isLeft = (name: string) =>
            this.#groupOnly.some(({ column: { id } }) => name === id || name.startsWith(`${id}@`))
        return Object.fromEntries(Object.entries(all).filter(([name]) => !isLeft(name)))
    }

    #openingCells(level: number, row: RawRow) {
        const cells: ResultRow['cells'] = {}
        for (const cell of this.shape.levels[level]?.opening ?? []) {
            const { id } = cell.plan.column
            const shown = this.#cells.get(id)
            if (!shown) continue
            cells[id] = cellValue(row[cell.value] ?? null, shown.type)
            if (shown.type === 'money') this.#addCode(cells, cell, shown, row)
        }
        return cells
    }
}

function add(map: Map<string, RawRow[]>, key: string, row: RawRow) {
    const list = map.get(key) ?? []
    list.push(row)
    map.set(key, list)
}

/** A detail row and its child rows. */
export function detailEntries(
    shape: Shape,
    detail: RawRow,
    children: ChildRows = NO_CHILDREN,
    {
        trail = [],
        place,
    }: { trail?: readonly RawRow[]; place?: Pick<ResultRow, 'depth' | 'section'> } = {}
): Entry[] {
    const row = detailRow(shape, detail, place)
    const under = childrenOf(shape, children, { row, origin: detail })
    return [
        { row, trail, detail, isPast: false, mixed: blankColumns(shape, detail) },
        ...under.map(child => ({ row: child, trail, isPast: false, mixed: [] })),
    ]
}

/** The key of the group around a row of a level. */
export const parentKeyOf = (row: RawRow, currencies: number) =>
    keyText(groupKeyOf(row, Number(row[LEVEL] ?? 0) - 1, currencies))

function levelsOf(rows: readonly RawRow[], currencies: number): LevelSource {
    const children = new Map<string, RawRow[]>()
    const totals: RawRow[] = []
    for (const row of rows) {
        if (Number(row[LEVEL] ?? 0) === 0) totals.push(row)
        else add(children, parentKeyOf(row, currencies), row)
    }
    return { totals, under: parent => children.get(keyText(parent)) ?? [] }
}

/** All rows of the result, from rows that are in memory. */
export function assemble(shape: GroupedShape, rows: LevelRows): Entry[] {
    const { levels, details, leaves, children, isCut } = rows
    const assembly = new Assembly(shape, levelsOf(levels, shape.currencies.length), isCut)
    const inside = new Map<string, RawRow[]>()
    for (const row of details) {
        const leaf = leaves[Number(row[LEAF])]
        if (leaf) add(inside, keyText(leaf), row)
    }
    const entries: Entry[] = []
    for (const item of assembly.items()) {
        if ('row' in item) {
            entries.push(item)
            continue
        }
        for (const detail of inside.get(keyText(item.key)) ?? []) {
            entries.push(...assembly.details(item, detail, children))
        }
    }
    return entries
}

/** The columns whose totals are apart for two currencies or more. */
export function mixedColumns(shape: Shape, totals: readonly RawRow[], codes: readonly string[]) {
    const isMixed = (id: string) => {
        const i = codes.indexOf(id)
        const seen = new Set(totals.map(row => (i < 0 ? null : (row[currencyName(i)] ?? null))))
        seen.delete(null)
        return seen.size > 1
    }
    return shownCells(shape).flatMap(({ plan, code }) =>
        code && 'id' in code && isMixed(code.id) ? [plan.column.id] : []
    )
}
