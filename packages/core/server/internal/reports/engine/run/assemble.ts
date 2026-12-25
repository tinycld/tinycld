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
import type {
    LevelCell,
    LevelPlan,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import {
    BLANK,
    firstLabel,
    plainText,
    type RowLabel,
} from '@tinycld/core/server/internal/reports/engine/run/labels'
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
import type { ColumnPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import {
    LABEL_VALUE_TOKEN,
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

class Assembly {
    readonly entries: Entry[] = []
    readonly #children = new Map<string, RawRow[]>()
    readonly #details = new Map<string, RawRow[]>()
    readonly #cells: ReadonlyMap<string, CellPlan>
    readonly #groupOnly: readonly ColumnPlan[]
    readonly #totals: RawRow[] = []

    constructor(
        readonly shape: GroupedShape,
        readonly rows: LevelRows
    ) {
        const shown = shownCells(shape)
        this.#cells = new Map(shown.map(cell => [cell.plan.column.id, cell]))
        this.#groupOnly = shown.map(({ plan }) => plan).filter(plan => isGroupOnly(shape, plan))
        for (const row of rows.levels) {
            const level = Number(row[LEVEL] ?? 0)
            if (level === 0) this.#totals.push(row)
            else add(this.#children, keyText(this.#key(row, level - 1)), row)
        }
        for (const row of rows.details) {
            const leaf = rows.leaves[Number(row[LEAF])]
            if (leaf) add(this.#details, keyText(leaf), row)
        }
    }

    #key(row: RawRow, level: number) {
        return groupKeyOf(row, level, this.shape.currencies.length)
    }

    run() {
        const { plan } = this.shape
        const codes = this.#totals.map(row => ({ row, key: this.#key(row, 0) }))
        codes.sort((a, b) => (keyText(a.key) < keyText(b.key) ? -1 : 1))
        for (const { row, key } of codes) {
            this.#addChildren({ key, depth: 0, trail: [] }, 1)
            if (plan.spec.noTotal) continue
            const total: ResultRow = {
                id: totalId(key),
                kind: 'total',
                depth: 0,
                label: 'Total',
                cells: this.#levelCells(0, row),
            }
            this.#push(total, { trail: [], origin: row, level: 0 })
        }
        return this.entries
    }

    #push(
        row: ResultRow,
        {
            trail,
            origin,
            level,
            isPast = false,
        }: Pick<Entry, 'trail'> & { origin: RawRow; level: number; isPast?: boolean }
    ) {
        const { cells = [], opening = [] } = this.shape.levels[level] ?? {}
        // A cell of a pivot is blank only where the total of its row is blank too
        const mixed = (row.kind === 'opening' ? opening : cells).flatMap(cell =>
            cell.mixed && isTrue(origin[cell.mixed]) ? [cell.plan.column.id] : []
        )
        this.entries.push({ row, trail, isPast, mixed })
    }

    #addChildren(parent: Parent, level: number) {
        const { plan } = this.shape
        const { group } = plan.groups[level - 1] ?? {}
        for (const row of this.#children.get(keyText(parent.key)) ?? []) {
            const isBlank = group?.blank === 'skip' && (row[keyName(level - 1)] ?? null) === null
            // The rows below take the place of this one
            if (isBlank || isTrue(row.inl)) {
                const key = this.#key(row, level)
                this.#addChildren({ ...parent, key, trail: [...parent.trail, row] }, level + 1)
            } else if (group) this.#addGroup(parent, row, level, group)
        }
    }

    #canOpen(row: RawRow, level: number, { opening }: SpecGroup) {
        // A group with an opening row shows it, also with no row under it
        if (opening) return true
        // The rows of the last group of a pivot are in its columns
        if (this.shape.pivot && level === this.shape.plan.groups.length) return false
        if (Number(row.cnt) === 0 && !this.shape.isFilled(level + 1)) return false
        return row.kid === undefined || row.kid === null || Number(row.kid) > 0
    }

    #addGroup(parent: Parent, origin: RawRow, level: number, group: SpecGroup) {
        const { shape } = this
        const key = this.#key(origin, level)
        const id = groupId(key)
        const canExpand = this.#canOpen(origin, level, group)
        const expanded = canExpand && shape.isOpen(key, level)
        const label = this.#label(origin, level)
        const { depth, section } = parent
        const place = { depth, level, groupKey: [...key] }
        const from = { trail: [...parent.trail, origin], origin, level }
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
            cells: this.#groupCells(level, origin),
        }
        this.#push(own, { ...from, isPast })
        if (!expanded) return
        if (group.opening) {
            const opening: ResultRow = {
                id: `opening:${keyText(key)}`,
                kind: 'opening',
                depth: depth + 1,
                section: id,
                groupKey: [...key],
                ...this.#openingLabel(level, group.opening.label),
                cells: this.#openingCells(level, origin),
            }
            this.#push(opening, { ...from, isPast })
        }
        if (level < shape.plan.groups.length) {
            this.#addChildren({ key, depth: depth + 1, section: id, trail: from.trail }, level + 1)
        } else this.#addDetails(key, id, depth + 1, from.trail)
        if (!group.subtotals) return
        const subtotal: ResultRow = {
            id: `s:${keyText(key)}`,
            kind: 'subtotal',
            ...place,
            ...label,
            label: `Total ${label.label}`,
            section: id,
            cells: this.#subtotalCells(level, origin),
        }
        this.#push(subtotal, from)
    }

    #addDetails(key: GroupKey, section: string, depth: number, trail: readonly RawRow[]) {
        const { shape, rows } = this
        for (const detail of this.#details.get(keyText(key)) ?? []) {
            const place = { depth, section }
            this.entries.push(...detailEntries(shape, detail, rows.children, { trail, place }))
        }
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

    #levelCells(level: number, row: RawRow): ResultRow['cells'] {
        const { shape } = this
        const cells = noChildCells(shape)
        for (const cell of shape.levels[level]?.cells ?? []) {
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
        for (const [i, { value }] of (cell ? (shape.levels[level]?.pivot ?? []) : []).entries()) {
            if (cell) cells[pivotId(cell, i)] = row[value] ?? null
        }
        return cells
    }

    #addCode(cells: ResultRow['cells'], cell: LevelCell, shown: CellPlan, row: RawRow) {
        addCode(this.shape, cells, { ...cell, id: cell.plan.column.id, shown: shown.code }, row)
    }

    /** The cells of a group. A column that is blank on the detail rows shows its own value here. */
    #groupCells(level: number, row: RawRow) {
        const cells = this.#levelCells(level, row)
        for (const { column } of this.#groupOnly) {
            const { id, blankText } = column
            if (cells[id] === null && blankText !== undefined) cells[`${id}@blank`] = blankText
        }
        return cells
    }

    #subtotalCells(level: number, row: RawRow) {
        const isLeft = (name: string) =>
            this.#groupOnly.some(({ column: { id } }) => name === id || name.startsWith(`${id}@`))
        const cells = Object.entries(this.#levelCells(level, row))
        return Object.fromEntries(cells.filter(([name]) => !isLeft(name)))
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

export const assemble = (shape: GroupedShape, rows: LevelRows): Entry[] =>
    new Assembly(shape, rows).run()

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
