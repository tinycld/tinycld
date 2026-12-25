import type { CellDisplay } from '@tinycld/core/shared/internal/reports/format'
import {
    CELL_TONES,
    type CellTone,
    type CellValue,
    type Notice,
    type ResultColumn,
    type ResultRow,
    type RunResult,
} from '@tinycld/core/shared/internal/reports/types'

// The rows of a run as the table draws them. Groups load lazily on the server
// (options.expand), so a closed group's children are simply not in the result:
// folding is a new run, never a client-side hide.

export type VisibleRow = {
    row: ResultRow
    cells: Record<string, CellValue>
    /** A group row that can open or close. */
    isToggle: boolean
    isOpen: boolean
    /** A closed group the reader opened whose run has not landed yet: drawn open, with a spinner. */
    isPending: boolean
}

const NO_CELLS: Record<string, CellValue> = {}

// The engine names the column whose cell a detail row's label repeats
// (labelColumn): the first column, a child row's level's first column, or the
// column a detail label of exactly {col} reads. The label already shows it, so
// that cell is left out. A label that repeats no cell (any other detail label
// formula) leaves every cell.
function unlabelledCells(row: ResultRow) {
    const { labelColumn } = row
    if (!labelColumn) return row.cells
    return Object.fromEntries(Object.entries(row.cells).filter(([id]) => id !== labelColumn))
}

/** What visibleRows reads of the spec: which group rows end in a subtotal row. */
export type SubtotalSpec = {
    groups?: readonly { subtotals?: boolean }[] | null
    layout?: readonly unknown[] | null
}

// Whether the engine ends this group row with its own subtotal row
// (assemble.go groupWithLabel): an open group of a level with subtotals; in a
// layout report every group of such a level, open or closed, and every layout
// section (level 1). A paged run may send that subtotal row on a later page.
function endsInSubtotal(row: ResultRow, spec: SubtotalSpec): boolean {
    const isLayout = (spec.layout?.length ?? 0) > 0
    // With a skipped level (groups[].blank) a row's depth no longer gives its level.
    const level = row.level ?? row.depth + 1
    const hasSubtotals = (isLayout && level === 1) || spec.groups?.[level - 1]?.subtotals === true
    return hasSubtotals && (row.expanded === true || isLayout)
}

const isGroupOnlyKey = (key: string, groupOnly: readonly string[]) =>
    groupOnly.some(id => key === id || key.startsWith(`${id}@`))

// A group row that ends in a subtotal keeps only the cells of the group-only
// columns (each <id> and <id>@ key); with none of them it gets the one NO_CELLS.
function groupOnlyCells(row: ResultRow, groupOnly: readonly string[]) {
    if (groupOnly.length === 0) return NO_CELLS
    const kept = Object.entries(row.cells).filter(([key]) => isGroupOnlyKey(key, groupOnly))
    return kept.length === 0 ? NO_CELLS : Object.fromEntries(kept)
}

function rowCells(
    row: ResultRow,
    withSubtotal: Set<string>,
    spec: SubtotalSpec | null,
    groupOnly: readonly string[]
) {
    if (row.kind === 'group' && withSubtotal.has(row.id)) return groupOnlyCells(row, groupOnly)
    if (row.kind === 'group' && spec && endsInSubtotal(row, spec))
        return groupOnlyCells(row, groupOnly)
    if (row.kind === 'detail') return unlabelledCells(row)
    return row.cells
}

// A figure is never shown twice (the report shell's rule): a group row that its own
// subtotal row follows shows no figures (a closed group with no subtotal row keeps
// its figures), and a detail row shows its label once, not again in a cell. With
// the spec, a group row whose subtotal row has not loaded yet (it comes on a later
// page) shows no figures either, so its figures never show and then go. Such a
// group row keeps the cells of the group-only columns (ResultColumn.groupOnly):
// they name the group, and the engine leaves them off the subtotal row. With no
// columns given, no column is group-only.
export function visibleRows(
    rows: readonly ResultRow[],
    spec: SubtotalSpec | null = null,
    columns: readonly Pick<ResultColumn, 'id' | 'groupOnly'>[] = []
): VisibleRow[] {
    const groupOnly = columns.filter(column => column.groupOnly).map(column => column.id)
    const withSubtotal = new Set(
        rows.flatMap(row => (row.kind === 'subtotal' && row.section ? [row.section] : []))
    )
    // The server never sends such a row under a folded section; this keeps a stale
    // page (held or merged from before a fold) from showing one.
    const folded = new Set(
        rows.flatMap(row => (row.kind === 'group' && row.expanded !== true ? [row.id] : []))
    )
    const shown = rows.filter(row => !(isSectionRow(row) && row.section && folded.has(row.section)))
    return shown.map(row => {
        const isGroup = row.kind === 'group'
        return {
            row,
            cells: rowCells(row, withSubtotal, spec, groupOnly),
            isToggle: isGroup && row.canExpand === true,
            isOpen: isGroup && row.expanded === true,
            isPending: false,
        }
    })
}

/**
 * Which groups a run opens: every one (`all`, Expand all), the levels the report
 * marks open (`isDefault`), or only `keys` (after Collapse all). On the first two,
 * `keys` adds groups of closed levels the reader opened, and `collapsed` holds the
 * groups the reader closed (J1b, R2): the server gets the few folds, never the
 * list of every other open group, which has no limit in a paged report.
 */
export type Expansion = {
    all: boolean
    keys: readonly unknown[][]
    collapsed: readonly unknown[][]
    isDefault?: boolean
}

export const DEFAULT_EXPANSION: Expansion = { all: false, keys: [], collapsed: [], isDefault: true }
export const NO_EXPANSION: Expansion = { all: false, keys: [], collapsed: [] }
export const EXPAND_ALL: Expansion = { all: true, keys: [], collapsed: [] }

const keyText = (key: readonly unknown[] | undefined) => JSON.stringify(key ?? [])

const hasKey = (keys: readonly unknown[][], key: readonly unknown[]) => {
    const text = keyText(key)
    return keys.some(k => keyText(k) === text)
}

const withoutKeys = (keys: readonly unknown[][], drop: ReadonlySet<string>) =>
    keys.filter(k => !drop.has(keyText(k)))

const withKey = (keys: readonly unknown[][], key: unknown[]) =>
    hasKey(keys, key) ? keys : [...keys, key]

// The row and every group row whose chain of sections reaches it. Rows come parent
// first, so one pass finds them all.
function groupAndDescendants(row: ResultRow, rows: readonly ResultRow[]): Set<string> {
    const ids = new Set([row.id])
    for (const r of rows) {
        if (r.kind === 'group' && r.section !== undefined && ids.has(r.section)) ids.add(r.id)
    }
    return ids
}

// The keys of the row's group and of every group under it.
function subtreeKeys(row: ResultRow, rows: readonly ResultRow[]): Set<string> {
    const ids = groupAndDescendants(row, rows)
    return new Set(rows.filter(r => ids.has(r.id)).map(r => keyText(r.groupKey)))
}

// Under Expand all or the open levels, a press changes only the group pressed. A
// group the reader closed opens by leaving `collapsed`; any other closed group is
// of a closed level and opens by its key (under the open levels only). An open group the reader opened by its
// key closes by losing it; one open by its level closes by a fold. Closing a group
// also forgets what was opened or folded under it.
function toggleOnOpenBase(
    expansion: Expansion,
    row: ResultRow,
    rows: readonly ResultRow[]
): Expansion {
    const key = row.groupKey ?? []
    if (!row.expanded) {
        if (hasKey(expansion.collapsed, key)) {
            return {
                ...expansion,
                collapsed: withoutKeys(expansion.collapsed, new Set([keyText(key)])),
            }
        }
        // Under Expand all every group but the folds is open and the run sends no
        // `expand` (expansionOptions): a key held here would never reach the
        // engine, so a press on any other closed group changes nothing.
        if (expansion.all) return expansion
        return { ...expansion, keys: withKey(expansion.keys, key) }
    }
    const subtree = subtreeKeys(row, rows)
    const below = new Set([...subtree].filter(text => text !== keyText(key)))
    const keys = withoutKeys(expansion.keys, subtree)
    const collapsed = withoutKeys(expansion.collapsed, below)
    if (hasKey(expansion.keys, key)) return { ...expansion, keys, collapsed }
    return { ...expansion, keys, collapsed: [...collapsed, key] }
}

export function toggleGroup(
    expansion: Expansion,
    row: ResultRow,
    rows: readonly ResultRow[]
): Expansion {
    if (expansion.all || expansion.isDefault) return toggleOnOpenBase(expansion, row, rows)
    const key = row.groupKey ?? []
    if (!row.expanded) return { ...expansion, keys: withKey(expansion.keys, key) }
    return { ...expansion, keys: withoutKeys(expansion.keys, subtreeKeys(row, rows)) }
}

/** What withPendingOpen reads of the spec: which group levels open by default. */
export type PendingSpec = { groups?: readonly { open?: boolean }[] | null }

// Whether the expansion asks this closed group open, as the engine reads it
// (expansionOptions, R2): every group but the folds under Expand all; under the
// open levels, a group of an open level that is not folded or one opened by its
// key; otherwise one opened by its key.
function asksOpen(expansion: Expansion, row: ResultRow, spec: PendingSpec | null): boolean {
    const key = row.groupKey ?? []
    if (hasKey(expansion.collapsed, key)) return false
    if (expansion.all) return true
    if (hasKey(expansion.keys, key)) return true
    if (!expansion.isDefault) return false
    const level = row.level ?? row.depth + 1
    return spec?.groups?.[level - 1]?.open === true
}

/**
 * While a run is on its way (isUpdating), a closed group the expansion asks open is
 * drawn open and pending, so the press shows at once; the run that lands draws it
 * open with its rows. With no run on its way the rows are returned unchanged.
 */
export function withPendingOpen(
    rows: VisibleRow[],
    expansion: Expansion,
    spec: PendingSpec | null,
    isUpdating: boolean
): VisibleRow[] {
    if (!isUpdating) return rows
    return rows.map(item =>
        item.isToggle && !item.isOpen && asksOpen(expansion, item.row, spec)
            ? { ...item, row: { ...item.row, expanded: true }, isOpen: true, isPending: true }
            : item
    )
}

export function foldAllLabel(rows: readonly ResultRow[]): 'Collapse all' | 'Expand all' | null {
    const toggles = rows.filter(row => row.kind === 'group' && row.canExpand)
    if (toggles.length === 0) return null
    return toggles.some(row => row.expanded) ? 'Collapse all' : 'Expand all'
}

export function foldAllTarget(rows: readonly ResultRow[]): Expansion {
    return foldAllLabel(rows) === 'Collapse all' ? NO_EXPANSION : EXPAND_ALL
}

// R2: with `collapse` sent (even empty), the open levels stay open and `expand`
// only adds groups of closed levels; without it, a sent `expand` opens only its
// own groups (after Collapse all). A default state with no change sends nothing,
// so it is the first run's body.
export function expansionOptions(expansion: Expansion): {
    expand?: unknown[][]
    expandAll?: boolean
    collapse?: unknown[][]
} {
    const collapse = [...expansion.collapsed]
    if (expansion.all)
        return collapse.length > 0 ? { expandAll: true, collapse } : { expandAll: true }
    if (!expansion.isDefault) return { expand: [...expansion.keys] }
    if (expansion.keys.length === 0 && collapse.length === 0) return {}
    const expand = expansion.keys.length > 0 ? { expand: [...expansion.keys] } : {}
    return { ...expand, collapse }
}

export type FigureTone = CellTone | 'normal'

const isCellTone = (value: unknown): value is CellTone =>
    typeof value === 'string' && (CELL_TONES as readonly string[]).includes(value)

/**
 * The tone a cell is drawn in: a red or error figure keeps its danger tone on any
 * row; then the cell's own tone (`<id>@tone`, spec `columns[].tone`); then another
 * figure of a muted group row is muted (R2).
 */
export function figureTone(
    row: Pick<ResultRow, 'kind' | 'muted' | 'cells'>,
    display: Pick<CellDisplay, 'isRed' | 'isError'>,
    column: Pick<ResultColumn, 'id'>
): FigureTone {
    if (display.isRed || display.isError) return 'danger'
    const tone = row.cells[`${column.id}@tone`]
    if (isCellTone(tone)) return tone
    return isMutedGroup(row) ? 'muted' : 'normal'
}

/** A group row its level's muted condition holds for; subtotal and total rows never are. */
export const isMutedGroup = (row: Pick<ResultRow, 'kind' | 'muted'>) =>
    row.kind === 'group' && row.muted === true

/** A result with no detail row and no group row is empty: totals alone do not count. */
export function hasRows(rows: readonly ResultRow[]): boolean {
    return rows.some(row => row.kind === 'detail' || row.kind === 'group')
}

const union = (a: readonly string[] = [], b: readonly string[] = []) => [...new Set([...a, ...b])]

// A notice's sentences as the server sent them: its parts, or its message as one.
const sentencesOf = (notice: Notice): string[] => notice.parts ?? [notice.message]

// A page names only what its own rows and conditions show (a mixedCurrency
// notice names the columns blank on that page), so one code's notices from
// several pages join: their columns, conditions and sentences each once, in
// the order the pages first name them. A sentence is one of the server's
// parts (or a whole message of one sentence), never cut from the text here.
function joinNotices(a: Notice, b: Notice): Notice {
    const parts = union(sentencesOf(a), sentencesOf(b))
    const notice: Notice = { ...a, message: parts.join(' ') }
    if (parts.length > 1) notice.parts = parts
    if (a.columns || b.columns) notice.columns = union(a.columns, b.columns)
    if (a.conditions || b.conditions) notice.conditions = union(a.conditions, b.conditions)
    return notice
}

function uniqueNotices(notices: readonly Notice[]): Notice[] {
    const byCode = new Map<string, Notice>()
    for (const notice of notices) {
        const earlier = byCode.get(notice.code)
        byCode.set(notice.code, earlier ? joinNotices(earlier, notice) : notice)
    }
    return [...byCode.values()]
}

const EMPTY_RESULT: RunResult = {
    columns: [],
    rows: [],
    notices: [],
    topics: [],
    page: null,
    params: [],
    headerLines: [],
}

// A computed row inside a section (layout[].within) belongs to that section: it
// is neither a whole-report row nor shown under a folded section.
const isSectionRow = (row: ResultRow) => row.kind === 'computed' && row.section !== undefined

const isWholeReportRow = (row: ResultRow) =>
    row.kind === 'total' || (row.kind === 'computed' && !isSectionRow(row))

// The rows of an earlier page without the whole-report rows the server appends
// after the page's slice: those repeat on every page, and only the newest page's
// figures are current.
function withoutAppendedTotals(rows: readonly ResultRow[]): readonly ResultRow[] {
    let end = rows.length
    while (end > 0 && isWholeReportRow(rows[end - 1])) end--
    return rows.slice(0, end)
}

// Every report pages by keyset (R9). A page holds its detail rows and, in a grouped
// report, the group, opening and subtotal rows between them in document order. A
// total or computed row inside the page's slice keeps its place there (a Total per
// currency block, a layout's computed rows); the whole-report rows after the slice's
// end are appended to every page. Pages are joined in order: each earlier page's
// trailing run of total and computed rows goes, and a row whose id an earlier page
// gave is kept once (R10), so a seam never shows a section's row twice.
export function mergePages(pages: readonly RunResult[]): RunResult {
    const last = pages[pages.length - 1]
    if (!last) return EMPTY_RESULT
    const seen = new Set<string>()
    const rows: ResultRow[] = []
    for (const page of pages) {
        const pageRows = page === last ? page.rows : withoutAppendedTotals(page.rows)
        for (const row of pageRows) {
            if (seen.has(row.id)) continue
            seen.add(row.id)
            rows.push(row)
        }
    }
    return {
        ...last,
        rows,
        notices: uniqueNotices(pages.flatMap(page => page.notices)),
    }
}

/** The merged run as the list shows it, and the whole-report rows it holds back. */
export type ShownResult = { result: RunResult; held: readonly ResultRow[] }

const NO_HELD: readonly ResultRow[] = []

// D8 (H1): every page ends with the whole-report rows (the Total, a layout's
// computed rows). While a later page is left, the list must not end in them, or
// the reader sees an end that is not the end; they are held back until the last
// page lands. The column measure still reads them (useTableLayout), so the Total's
// width is known from the first page. Not done in mergePages: runFirstPage joins
// several server pages into one first page with it, and must keep the Total.
export function holdWholeReportRows(result: RunResult): ShownResult {
    if (!result.page?.next) return { result, held: NO_HELD }
    const rows = withoutAppendedTotals(result.rows)
    if (rows.length === result.rows.length) return { result, held: NO_HELD }
    return { result: { ...result, rows: [...rows] }, held: result.rows.slice(rows.length) }
}
