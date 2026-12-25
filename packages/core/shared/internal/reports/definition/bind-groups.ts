import {
    type Binding,
    blankColumn,
    columnAt,
    findBlankReadLevels,
    groupAtLevel,
    isPivotCell,
    levelOf,
} from './binding'
import { isId, MOST_LABEL } from './params'
import { bindPath, checkLabelField } from './paths'
import type { ColumnPlan } from './plan'
import { LABEL_VALUE_TOKEN, type SpecGroup } from './schema'
import { characters } from './text'
import { sorted } from './walk'

const MOST_SORTS = 10
const MOST_GROUPS = 6
const MOST_PIVOT_COLUMNS = 200
const USUAL_PIVOT_COLUMNS = 50

export const isDayColumn = ({ path }: ColumnPlan) =>
    path === undefined || path.field.type === 'date' || path.field.type === 'datetime'

export const countOf = (text: string, part: string) => text.split(part).length - 1

export function bindSort(binding: Binding) {
    const { plan, problems } = binding
    const keys = plan.spec.sort ?? []
    if (keys.length > MOST_SORTS) {
        problems.bad('sort', `a report sorts by at most ${MOST_SORTS} columns`)
    }
    for (const [i, { col, formula, dir }] of keys.entries()) {
        const at = `sort.${i}`
        const isDescending = dir === 'desc'
        if (!col === !formula) problems.bad(at, 'a sort key is a column or a formula')
        else if (formula) plan.sort.push({ formula, at: `${at}.formula`, isDescending })
        else if (col) {
            const column = columnAt(binding, col, `${at}.col`)
            if (!column) continue
            if (column.nest > 0) problems.bad(`${at}.col`, 'child rows keep their own order')
            else plan.sort.push({ column, at: `${at}.col`, isDescending })
        }
    }
}

function bindOpening(binding: Binding, { opening }: SpecGroup, at: string) {
    if (!opening) return
    const { plan, problems } = binding
    const { label, labelValue, labelBucket, cells } = opening
    const tokens = countOf(label, LABEL_VALUE_TOKEN)
    const labelAt = `${at}.label`
    if (label === '' || characters(label) > MOST_LABEL) {
        problems.bad(labelAt, `an opening row has a label of 1 to ${MOST_LABEL} characters`)
    } else if (!labelValue && tokens > 0) {
        problems.bad(labelAt, `${LABEL_VALUE_TOKEN} in an opening row's label needs a labelValue`)
    } else if (labelValue && tokens !== 1) {
        problems.bad(
            labelAt,
            `an opening row with a labelValue has ${LABEL_VALUE_TOKEN} once in its label`
        )
    } else if (labelValue && label.replace(LABEL_VALUE_TOKEN, '').trim() === '') {
        problems.bad(labelAt, `an opening row's label has text besides ${LABEL_VALUE_TOKEN}`)
    }
    if (labelBucket && !labelValue) {
        problems.bad(`${at}.labelBucket`, 'a labelBucket needs a labelValue')
    }
    for (const [id] of sorted(cells)) {
        const cellAt = `${at}.cells.${id}`
        const column = columnAt(binding, id, cellAt)
        if (!column) continue
        if (column === plan.columns[0]) {
            problems.bad(cellAt, "the opening row's label fills the first column")
        } else if (column.nest > 0) {
            problems.bad(cellAt, 'a child row column has no opening cell')
        } else if (column.column.hidden) {
            problems.bad(
                cellAt,
                'a hidden column is never shown, so its opening cell would not show'
            )
        } else if (column.column.writeIn) {
            problems.bad(
                cellAt,
                'a write-in column has a cell on detail rows only, so it has no opening cell'
            )
        }
    }
}

function checkLevel({ problems }: Binding, group: SpecGroup, at: string, i: number, last: number) {
    const { blank, bucket, hideEmpty, inline } = group
    if (blank && i === last) {
        problems.bad(`${at}.blank`, 'the last level has no level below for its rows to pass to')
    } else if (blank && i === 0) {
        problems.bad(`${at}.blank`, 'the first level has no group above for its rows to sit under')
    } else if (blank && bucket) {
        problems.bad(`${at}.blank`, 'a bucketed level has no blank key to skip')
    }
    if (hideEmpty && i === last) {
        problems.bad(`${at}.hideEmpty`, 'the last level has no child groups to be empty of')
    }
    if (inline && i === last) {
        problems.bad(
            `${at}.inline`,
            "the last level has no child rows to show in the group's place"
        )
    } else if (inline && bucket) {
        problems.bad(`${at}.inline`, 'a bucketed level always shows its groups')
    }
}

export function bindGroups(binding: Binding) {
    const { plan, problems } = binding
    const groups = plan.spec.groups ?? []
    if (groups.length > MOST_GROUPS) {
        problems.bad('groups', `a report has at most ${MOST_GROUPS} group levels`)
    }
    const ids = new Set<string>()
    for (const [i, group] of groups.entries()) {
        const at = `groups.${i}`
        if (!isId(group.id) || ids.has(group.id)) {
            problems.bad(`${at}.id`, 'a group needs a unique id of letters, digits and _')
        }
        ids.add(group.id)
        const column = columnAt(binding, group.col, `${at}.col`)
        if (!column) continue
        if (column.nest > 0) {
            problems.bad(`${at}.col`, 'a report does not group by child rows')
            continue
        }
        if (group.bucket && !isDayColumn(column)) {
            problems.bad(`${at}.bucket`, 'only a date column has a bucket')
        }
        checkLevel(binding, group, at, i, groups.length - 1)
        if (!group.bucket && column.column.rollup) {
            problems.bad(
                `${column.at}.rollup`,
                'a column a group is grouped by cannot have a rollup'
            )
        }
        plan.groups.push({ group, column, at })
        bindOpening(binding, group, `${at}.opening`)
    }
}

function checkPivotRange({ plan, problems }: Binding, isDay: boolean) {
    const { range, bucket } = plan.spec.pivot ?? {}
    if (!range) return
    const at = 'pivot.range'
    const param = plan.spec.params?.find(({ id }) => id === range)
    if (!param) {
        problems.missing(at, 'unknown_param', `the report has no param "${range}"`)
    } else if (param.type !== 'dateRange') {
        problems.bad(
            at,
            `range is the id of a date range param, but "${range}" is a ${param.type} param`
        )
    } else if (!isDay) problems.bad(at, 'only a pivot over a date has a range')
    else if (!bucket) {
        problems.bad(
            at,
            "a range pivot needs a bucket: its columns are the range's days, months, quarters or years"
        )
    }
}

export function bindPivot(binding: Binding) {
    const { plan, problems } = binding
    const { pivot, groups = [], columns } = plan.spec
    if (!pivot) return
    const { maxColumns: most = USUAL_PIVOT_COLUMNS, labelField } = pivot
    if (groups.length === 0) problems.bad('pivot', 'a pivot needs at least one group')
    if (most < 1 || most > MOST_PIVOT_COLUMNS) {
        problems.bad('pivot.maxColumns', `maxColumns is 1 to ${MOST_PIVOT_COLUMNS}`)
    }
    const path = problems.keep(() => bindPath(plan, plan.base, pivot.path, 'pivot.path'))
    const isDay = !path || path.field.type === 'date' || path.field.type === 'datetime'
    if (path && labelField) {
        const { target } = path
        if (target) {
            problems.keep(() => checkLabelField(target, labelField, 'pivot.labelField'))
        } else {
            problems.bad(
                'pivot.labelField',
                'only a pivot over a link to a record shows a label field'
            )
        }
    }
    if (pivot.bucket && !isDay) problems.bad('pivot.bucket', 'only a date has a bucket')
    checkPivotRange(binding, isDay)
    const cell = columnAt(binding, pivot.cell, 'pivot.cell')
    if (cell) {
        if (!cell.column.aggregate || cell.totalHop >= 0) {
            problems.bad(
                'pivot.cell',
                'the pivot cell is a column with an aggregate, not a total across a to-many link'
            )
        }
        if (cell.column.rollup) {
            problems.bad(
                `${cell.at}.rollup`,
                "a pivot's cell column is totalled by its pivot columns"
            )
        }
        if (cell.column.hidden) {
            problems.bad(
                `${cell.at}.hidden`,
                "a pivot's cell column shows as the pivot's columns, so it is not hidden"
            )
        }
    }
    if (pivot.order && columns[0]?.id === pivot.cell) {
        problems.bad(
            'pivot.order',
            'the pivot cell is the first column, the label: no pivot column may come before it'
        )
    }
    if (groups.at(-1)?.opening) {
        problems.bad(
            `groups.${groups.length - 1}.opening`,
            'this level never opens, so it has no opening row'
        )
    }
    if (path && cell) plan.pivot = { pivot, path, cell, most }
}

/** The columns that have no figure above a level, and what reads them. */
export function bindBlankLevels(binding: Binding) {
    const { plan, problems } = binding
    const groups = plan.spec.groups ?? []
    for (const bound of plan.columns) {
        const { id, blankAbove, rollup, total } = bound.column
        if (!blankAbove) continue
        const at = `${bound.at}.blankAbove`
        const level = levelOf(plan, blankAbove)
        if (level === 0) {
            problems.missing(at, 'unknown_group', `the report has no group "${blankAbove}"`)
        } else if (rollup) {
            problems.bad(
                at,
                "a rollup already replaces the column's totals: it does not go with blankAbove"
            )
        } else if (total === 'rows') {
            problems.bad(
                at,
                'a total of the rows shown adds the rows of every level: it does not go with blankAbove'
            )
        } else if (isPivotCell(plan, id)) {
            problems.bad(at, "a pivot's cell column is totalled by its pivot columns")
        } else if (bound.nest > 0) {
            problems.bad(at, 'a child row column has no totals to leave blank')
        } else if (groups.some(group => group.col === id)) {
            problems.bad(
                at,
                "the column a group groups by labels that group's rows, so it cannot be blank on them"
            )
        } else bound.blankLevel = level
    }
    findBlankReadLevels(plan)
    for (const [i, { id, having, inline, muted }] of groups.entries()) {
        for (const [name, node] of Object.entries({ having, inline, muted })) {
            const blank = node && blankColumn(plan, node, i + 1)
            if (!blank) continue
            problems.bad(
                `groups.${i}.${name}`,
                `${name} of group "${id}" reads column "${blank.column.id}", which is blank above group "${groupAtLevel(plan, blank.blankLevel)}"`
            )
        }
    }
}
