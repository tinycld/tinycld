import { MOST_COLUMNS } from './bind-columns'
import { type Binding, blankColumn, columnAt, groupAtLevel, isPivotCell } from './binding'
import { countKinds } from './context'
import { isId, MOST_LABEL } from './params'
import type { ColumnPlan } from './plan'
import { cellPlaceProblem, DISPLAY_WIDTHS, type DisplayLayout, type ReportSpec } from './schema'
import { characters } from './text'
import { formulasOf, sorted, walk } from './walk'

const MOST_ITEMS = 200

type LayoutItem = NonNullable<ReportSpec['layout']>[number]

/** The key of a section as the rows of the report have it. SQLite keeps true as 1. */
function sectionKey(key: unknown): string | null {
    if (typeof key === 'boolean') return JSON.stringify(key ? 1 : 0)
    if (key === null || typeof key === 'string' || typeof key === 'number') {
        return JSON.stringify(key)
    }
    return null
}

function itemProblem(item: LayoutItem, ids: ReadonlySet<string>): string | null {
    const { section, row, title = '', label = '', key, formula, within, cells } = item
    const id = section || row || ''
    const hasCells = Object.keys(cells ?? {}).length > 0
    if (!isId(id) || ids.has(id)) {
        return 'a layout item needs a unique id of letters, digits and _'
    }
    if (section && (key === undefined || formula || label || within || hasCells)) {
        return 'a section has a title and the key of a first-level group'
    }
    if (row && ((!formula && !hasCells) || key !== undefined || title)) {
        return 'a computed row has a label and a formula or cells'
    }
    if (characters(title) > MOST_LABEL || characters(label) > MOST_LABEL) {
        return `a title or label has at most ${MOST_LABEL} characters`
    }
    return null
}

function checkFirstGroup({ plan, problems }: Binding) {
    const { groups = [] } = plan.spec
    const [first] = groups
    if (!first) {
        problems.bad('layout', 'a layout selects rows by the first group, so it needs a group')
        return
    }
    if (first.having) {
        problems.bad(
            'groups.0.having',
            "a layout's sections are fixed rows: hide rows on a deeper group"
        )
    }
    if (groups.length < 2) return
    if (first.hideEmpty) {
        problems.bad(
            'groups.0.hideEmpty',
            "a layout's sections are fixed rows: hide empty groups on a deeper group"
        )
    }
    if (first.inline) problems.bad('groups.0.inline', "a layout's sections always show")
}

function bindCells(binding: Binding, { cells }: LayoutItem, at: string) {
    const { plan, problems } = binding
    for (const [id] of sorted(cells)) {
        const cellAt = `${at}.cells.${id}`
        const column = columnAt(binding, id, cellAt)
        if (!column) continue
        if (column === plan.columns[0]) {
            problems.bad(cellAt, "the row's label fills the first column")
        } else if (isPivotCell(plan, id)) {
            problems.bad(cellAt, "a pivot's cell column is filled by the row's formula")
        } else if (column.column.writeIn) {
            problems.bad(
                cellAt,
                'a write-in column has a cell on detail rows only, so a computed row fills no cell of it'
            )
        }
    }
}

export function bindLayout(binding: Binding) {
    const { plan, problems } = binding
    const items = plan.spec.layout ?? []
    if (items.length === 0) return
    if (items.length > MOST_ITEMS) {
        problems.bad('layout', `a layout has at most ${MOST_ITEMS} items`)
    }
    checkFirstGroup(binding)
    const ids = new Set<string>()
    const sections = new Set<string>()
    const keys = new Set<string>()
    const all = new Set(items.flatMap(({ section, row }) => [section, row]))
    for (const [i, item] of items.entries()) {
        const { section, row, within } = item
        const at = `layout.${i}`
        if (!section === !row) {
            problems.bad(at, 'a layout item is a section or a computed row')
            continue
        }
        const problem = itemProblem(item, ids)
        if (problem) problems.bad(at, problem)
        if (section && item.key !== undefined) {
            const key = sectionKey(item.key)
            if (key === null) {
                problems.bad(`${at}.key`, 'a section key is text, a number, true, false or null')
            } else if (keys.has(key)) {
                problems.bad(`${at}.key`, 'two sections show the same group')
            } else keys.add(key)
        }
        if (row) bindCells(binding, item, at)
        if (row && within && !sections.has(within)) {
            if (all.has(within)) {
                problems.bad(`${at}.within`, 'within names a section earlier in the layout')
            } else {
                problems.missing(
                    `${at}.within`,
                    'unknown_section',
                    `the layout has no section "${within}"`
                )
            }
        }
        if (section) sections.add(section)
        ids.add(section || row || '')
    }
}

function bindSectionPercent(
    binding: Binding,
    bound: ColumnPlan,
    sections: ReadonlySet<string | undefined>
) {
    const { plan, problems } = binding
    const { formula, aggregate } = bound.column
    if (formula?.op !== 'percentOfSection') return
    const at = `${bound.at}.${bound.toneOf ? 'when' : 'formula'}`
    const { subtotal, args = [], scale = 0 } = formula
    const [arg] = args
    if (!plan.spec.layout?.length) {
        problems.bad(
            at,
            "percentOfSection divides by a layout section's total: only a report with a layout has sections"
        )
    } else if (!subtotal) {
        problems.bad(`${at}.subtotal`, 'percentOfSection names its section in subtotal')
    } else if (!sections.has(subtotal)) {
        problems.missing(
            `${at}.subtotal`,
            'unknown_subtotal',
            `the layout has no section "${subtotal}"`
        )
    } else if (aggregate) {
        problems.bad(
            `${bound.at}.aggregate`,
            'a percent of a section has no aggregate: each row shows its own share'
        )
    } else if (args.length !== 1 || !arg?.col || countKinds(arg) !== 1) {
        problems.bad(`${at}.args.0`, 'percentOfSection takes one column, {"col": <id>}')
    } else {
        const of = columnAt(binding, arg.col, `${at}.args.0`)
        if (!of) return
        const blank = blankColumn(plan, arg, 1)
        if (blank) {
            problems.bad(
                `${at}.args.0`,
                `percentOfSection reads column "${blank.column.id}", which is blank above group "${groupAtLevel(plan, blank.blankLevel)}": the total of section "${subtotal}" is blank`
            )
        } else {
            plan.percents.set(bound.column.id, { column: bound, of, section: subtotal, scale })
        }
    }
}

/** The run fills a percent of a section after the totals, so nothing else reads such a column. */
export function bindSectionPercents(binding: Binding) {
    const { plan, problems } = binding
    const { layout = [], groups = [] } = plan.spec
    const sections = new Set(layout.map(({ section }) => section).filter(Boolean))
    for (const bound of plan.columns) bindSectionPercent(binding, bound, sections)
    for (const formula of formulasOf(plan.spec)) {
        walk(formula.node, formula.at, plan.lookups, (node, at) => {
            const isWhole = formula.part === 'column' && node === formula.node
            if (node.op === 'percentOfSection' && !isWhole) {
                problems.bad(at, "percentOfSection is a column's whole formula, not a part of one")
            } else if (node.col && plan.percents.has(node.col)) {
                problems.bad(
                    at,
                    `no formula reads "${node.col}": a percent of a section is filled after the report's totals`
                )
            }
        })
    }
    for (const [i, { col }] of groups.entries()) {
        if (!plan.percents.has(col)) continue
        problems.bad(`groups.${i}.col`, 'a report does not group by a percent of a section')
    }
    for (const [i, { cells }] of layout.entries()) {
        for (const [id] of sorted(cells)) {
            if (!plan.percents.has(id)) continue
            problems.bad(
                `layout.${i}.cells.${id}`,
                "a percent of a section divides the row's own cell: it takes no cell formula"
            )
        }
    }
}

function bindArrangement(binding: Binding, { tracks, cells }: DisplayLayout, at: string) {
    const { problems } = binding
    if (cells.length === 0 || cells.length > MOST_COLUMNS) {
        problems.bad(
            `${at}.cells`,
            cells.length === 0
                ? 'a layout places at least one column'
                : `a layout places at most ${MOST_COLUMNS} columns`
        )
        return
    }
    const placed = new Set<string>()
    for (const [i, cell] of cells.entries()) {
        const cellAt = `${at}.cells.${i}`
        const column = columnAt(binding, cell.col, `${cellAt}.col`)
        if (column && placed.has(cell.col)) {
            problems.bad(`${cellAt}.col`, 'a column is placed once per layout')
        } else if (column?.column.hidden) {
            problems.bad(`${cellAt}.col`, 'a hidden column is never shown, so no layout places it')
        }
        placed.add(cell.col)
        const problem = cellPlaceProblem(tracks, cell)
        if (problem) problems.bad(cellAt, problem)
    }
}

/** The settings that the table reads: they name columns that the reader sees. */
export function bindDisplay(binding: Binding) {
    const { plan, problems } = binding
    const { columns, layouts = [] } = plan.spec.display ?? {}
    for (const [id] of sorted(columns)) {
        const at = `display.columns.${id}`
        if (columnAt(binding, id, at)?.column.hidden) {
            problems.bad(at, 'a hidden column is never shown, so it has no fit')
        }
    }
    if (layouts.length > DISPLAY_WIDTHS.length) {
        problems.bad(
            'display.layouts',
            `a report has at most ${DISPLAY_WIDTHS.length} display layouts, one per width`
        )
        return
    }
    const widths = new Set<string>()
    for (const [i, layout] of layouts.entries()) {
        const at = `display.layouts.${i}`
        if (widths.has(layout.width)) problems.bad(`${at}.width`, 'one layout per width')
        widths.add(layout.width)
        bindArrangement(binding, layout, at)
    }
}
