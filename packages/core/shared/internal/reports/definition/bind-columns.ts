import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import { type Binding, isPivotCell } from './binding'
import { isAggregate, isRunning } from './context'
import { MOST_SCALE } from './functions'
import { isId, MOST_LABEL } from './params'
import { bindPath } from './paths'
import { type ColumnPlan, type Hop, hopsKey, type Plan, WRITE_IN } from './plan'
import type { ReportSpec, SpecColumn, SpecNode } from './schema'
import { allowsAggregate } from './sources'
import { characters } from './text'
import { someNode } from './walk'

export const MOST_COLUMNS = 100
const MOST_FORMAT = 32

/** The column that a detail label of only `{ col }` repeats. */
const repeatedColumn = (label: SpecNode) =>
    Object.keys(label).length === 1 && label.col !== undefined ? label.col : undefined

/** The column that labels the detail rows: the first one, or the one that the detail label repeats. */
function labelColumn({ detail, columns }: ReportSpec): string | undefined {
    return detail?.label ? repeatedColumn(detail.label) : columns[0]?.id
}

/** The first message whose condition holds. */
const firstOf = (...rules: [condition: boolean, message: string][]) =>
    rules.find(([condition]) => condition)?.[1]

const isOutsideRow = (node: SpecNode) =>
    Boolean(
        node.path ||
            node.record ||
            node.subtotal ||
            node.outer ||
            node.link ||
            node.where ||
            node.source
    ) ||
    node.op === 'lookup' ||
    node.op === 'exists' ||
    node.op === 'notExists' ||
    isAggregate(node) ||
    isRunning(node)

/** The formula needs no row: it reads the values of the run only. */
const readsRunOnly = (node: SpecNode) =>
    !someNode(node, part =>
        Boolean(part.col || part.groupKey || part.pivotBound || isOutsideRow(part))
    )

function detailProblem(spec: ReportSpec, column: SpecColumn) {
    if (!column.detail) return
    return firstOf(
        [!spec.groups?.length, 'a column can be blank on detail rows only in a report with groups'],
        [spec.pivot !== undefined, 'a pivot report has no detail rows'],
        [
            column.id !== '' && column.id === labelColumn(spec),
            'this column labels the detail rows, so it cannot be blank on them',
        ]
    )
}

function showWhenProblem(plan: Plan, { id, showWhen }: SpecColumn, isFirst: boolean) {
    if (!showWhen) return
    return firstOf(
        [isFirst, 'the first column labels the rows, so it is always shown and has no showWhen'],
        [!readsRunOnly(showWhen), "a column's showWhen reads params and values only"],
        [
            isPivotCell(plan, id),
            "a pivot's cell column shows as the pivot's columns, so it has no showWhen",
        ]
    )
}

function toneProblem(plan: Plan, { id, tone, hidden, writeIn }: SpecColumn) {
    if (!tone) return
    return firstOf(
        [hidden === true, 'a hidden column is never shown, so it has no tone'],
        [writeIn === true, 'a write-in column is blank, so it has no tone'],
        [
            isPivotCell(plan, id),
            "a pivot's cell column shows as the pivot's columns, so it has no tone",
        ]
    )
}

function blankTextProblem(plan: Plan, { id, blankText, hidden, writeIn }: SpecColumn) {
    if (blankText === undefined) return
    return firstOf(
        [writeIn === true, 'a write-in column has no blank text'],
        [hidden === true, 'a hidden column has no blank text'],
        [
            isPivotCell(plan, id),
            "a pivot's cell column shows as the pivot's columns, so it has no blank text",
        ]
    )
}

function writeInProblem(spec: ReportSpec, column: SpecColumn, isFirst: boolean) {
    const isSorted = (spec.sort ?? []).some(key => key.col === column.id)
    const isGrouped = (spec.groups ?? []).some(group => group.col === column.id)
    return firstOf(
        [isFirst, 'the first column labels the rows, so it is not a write-in column'],
        [Boolean(column.path || column.formula), 'a write-in column has no path and no formula'],
        [column.aggregate !== undefined, 'a write-in column has no aggregate'],
        [Boolean(column.total || column.rollup), 'a write-in column has no total'],
        [column.drill !== undefined, 'a write-in column has no figure to drill'],
        [column.hidden === true, 'a write-in column is written on, so it is shown'],
        [
            column.detail !== undefined,
            'a write-in column is written on detail rows, so it is not blank on them',
        ],
        [
            spec.pivot !== undefined,
            'a pivot report has no detail rows to write on, so it has no write-in column',
        ],
        [isSorted, 'a write-in column is blank, so it is not a sort key'],
        [isGrouped, "a write-in column is blank, so it is not a group's column"]
    )
}

function rollupProblem(spec: ReportSpec, { column, nest }: ColumnPlan) {
    if (!column.rollup) return
    const levels = spec.groups?.length ?? 0
    if (column.total === 'rows') {
        return firstOf(
            [
                levels === 0,
                `with total "rows" a rollup is the cell of the innermost group's rows: the report needs a group`,
            ],
            [
                spec.pivot !== undefined,
                'a rollup does not go with total "rows" in a report with a pivot',
            ],
            [
                Boolean(spec.layout?.length) && levels < 2,
                'with total "rows" and a layout a rollup is the cell of the rows under a section: the report needs a group below the section group',
            ],
            [nest > 0, 'a child row column has no totals to replace']
        )
    }
    return firstOf([nest > 0, 'a child row column has no totals to replace'])
}

function bindScale({ problems }: Binding, plan: ColumnPlan, aggregate: Aggregate | undefined) {
    const { scale } = plan.column
    const at = `${plan.at}.scale`
    if (aggregate !== 'avg') {
        if (scale !== undefined) problems.bad(at, 'only an avg column has a scale')
    } else if (scale === undefined || scale < 0 || scale > MOST_SCALE) {
        problems.bad(at, `an avg column needs a scale from 0 to ${MOST_SCALE}`)
    } else plan.scale = scale
}

function bindColumnPath(binding: Binding, plan: ColumnPlan) {
    const { problems } = binding
    const { path, aggregate } = plan.column
    if (!path) return
    const bound = problems.keep(() =>
        bindPath(binding.plan, binding.plan.base, path, `${plan.at}.path`, 'column', aggregate)
    )
    if (!bound) return
    plan.path = bound
    plan.totalHop = bound.hops.findLastIndex(hop => hop.mode === 'aggregate')
    plan.nest = bound.hops.filter(hop => hop.mode === 'nest').length
    const isTotal = plan.totalHop >= 0
    const problem = aggregate
        ? firstOf(
              [plan.nest > 0, 'child rows are not totalled; add the link as a total instead'],
              [
                  !allowsAggregate(bound.field, aggregate),
                  `${bound.field.label} does not offer ${aggregate}`,
              ],
              [
                  isTotal && aggregate === 'countDistinct',
                  'a distinct count across a to-many link cannot be totalled; count the linked records',
              ],
              [
                  isTotal && Boolean(bound.field.currency),
                  'a total across a to-many link would add amounts of different currencies',
              ]
          )
        : firstOf([isTotal, 'a total across a to-many link needs an aggregate'])
    if (problem) problems.bad(`${plan.at}.aggregate`, problem)
    else if (aggregate) bindScale(binding, plan, aggregate)
}

function bindColumn(binding: Binding, column: SpecColumn, index: number) {
    const { plan, problems } = binding
    const { spec } = plan
    const at = `columns.${index}`
    const isFirst = index === 0
    const bound: ColumnPlan = {
        // A write-in column compiles as a column with a formula that is blank on each row
        column: column.writeIn ? { ...column, path: undefined, formula: WRITE_IN } : column,
        at,
        totalHop: -1,
        nest: 0,
        scale: 0,
        blankLevel: 0,
        blankReadLevel: 0,
    }
    const report = (part: string, message: string | undefined) => {
        if (message) problems.bad(part ? `${at}.${part}` : at, message)
    }
    if (!isId(column.id)) report('id', 'a column needs an id of letters, digits and _')
    else if (plan.byId.has(column.id)) report('id', `the id "${column.id}" is used twice`)
    else plan.byId.set(column.id, bound)
    if (
        characters(column.label ?? '') > MOST_LABEL ||
        characters(column.format ?? '') > MOST_FORMAT
    ) {
        report('', `a label has at most ${MOST_LABEL} characters and a format ${MOST_FORMAT}`)
    }
    if (column.hidden && isFirst) {
        report('hidden', 'the first column labels the rows, so it is shown')
    }
    report('detail', detailProblem(spec, column))
    report('showWhen', showWhenProblem(plan, column, isFirst))
    report('tone', toneProblem(plan, column))
    report('blankText', blankTextProblem(plan, column))
    if (column.writeIn) report('writeIn', writeInProblem(spec, column, isFirst))
    else if (!column.path === !column.formula) report('', 'a column has a path or a formula')
    plan.columns.push(bound)
    if (bound.column.path) bindColumnPath(binding, bound)
    else if (column.formula && column.aggregate) bindScale(binding, bound, column.aggregate)
    report('rollup', rollupProblem(spec, bound))
}

/** The condition of a tone is a column that no reader sees: it is computed with the row. */
function addToneColumns({ plan }: Binding) {
    for (const [i, { id, tone }] of plan.spec.columns.entries()) {
        const column = plan.byId.get(id)
        if (!tone || !column) continue
        const toneColumn: ColumnPlan = {
            column: { id: `@tone${i}`, formula: tone.when, hidden: true },
            at: `columns.${i}.tone`,
            totalHop: -1,
            nest: 0,
            scale: 0,
            blankLevel: 0,
            blankReadLevel: 0,
            toneOf: column,
        }
        column.tone = toneColumn
        plan.columns.push(toneColumn)
        plan.byId.set(toneColumn.column.id, toneColumn)
    }
}

export function bindColumns(binding: Binding) {
    const { plan, problems } = binding
    const { columns } = plan.spec
    if (columns.length === 0 || columns.length > MOST_COLUMNS) {
        problems.bad('columns', `a report has 1 to ${MOST_COLUMNS} columns`)
    }
    for (const [i, column] of columns.entries()) bindColumn(binding, column, i)
    addToneColumns(binding)
    for (const { column } of plan.columns) {
        const { id, formula, aggregate, rollup } = column
        if (formula && !aggregate && !rollup && !someNode(formula, isOutsideRow)) {
            plan.derived.add(id)
        }
    }
    bindChildRows(binding)
}

const hasEqualModes = (a: readonly Hop[], b: readonly Hop[]) =>
    a.every((hop, i) => hop.mode === b[i]?.mode)

/** The child rows of a report are one chain of links: each column with child rows is on it. */
function bindChildRows({ plan, problems }: Binding) {
    let chain: Hop[] = []
    let chainColumn = ''
    for (const { nest, path, at, column } of plan.columns) {
        if (nest === 0 || !path) continue
        const own = path.hops.slice(0, path.hops.findLastIndex(hop => hop.mode === 'nest') + 1)
        const length = Math.min(own.length, chain.length)
        const [ownStart, chainStart] = [own.slice(0, length), chain.slice(0, length)]
        if (hopsKey(ownStart) !== hopsKey(chainStart) || !hasEqualModes(ownStart, chainStart)) {
            problems.bad(
                `${at}.path`,
                `a report nests one chain of child rows; this column leaves the chain of "${chainColumn}"`
            )
        } else if (own.length > chain.length) {
            chain = own
            chainColumn = column.id
        }
    }
    for (const [i, hop] of chain.entries()) {
        if (hop.mode === 'nest') plan.nest.push({ hops: chain.slice(0, i + 1), columns: [] })
    }
    for (const column of plan.columns) plan.nest[column.nest - 1]?.columns.push(column)
    for (const { columns } of plan.nest) {
        const [first] = columns
        if (first?.column.detail) {
            problems.bad(
                `${first.at}.detail`,
                'this column labels the child rows, so it cannot be blank on them'
            )
        }
        if (first?.column.hidden) {
            problems.bad(
                `${first.at}.hidden`,
                'the first column of child rows labels the child rows, so it is shown'
            )
        }
    }
    for (const { nest, tone, at } of plan.columns) {
        if (tone && nest > 0) problems.bad(`${at}.tone`, 'a child row column has no tone')
    }
}
