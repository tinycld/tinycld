import {
    Checker,
    checkWhere,
    conditionAt,
    DetailContext,
    FillContext,
    FilterContext,
    formulaOf,
} from './checker'
import { evaluate } from './context'
import type { Currency } from './currency'
import { checkRunCondition, checkRunValue } from './heading'
import { LayoutChecker } from './layout'
import { addedCell, checkInColumn, keyIndex, Level, LevelContext, recordBelow } from './level'
import { checkLabelField } from './paths'
import { type ColumnPlan, type DrillPart, formulaAt, type Plan, type ResultType } from './plan'
import { Refused } from './problems'
import type { SpecNode } from './schema'
import type { SourceDefinition } from './sources'
import { checkAggregate, isCondition, isFigure, type Value } from './values'
import { formulasOf, partOf } from './walk'

// The types of all formulas, in the places where the engine compiles them. The first problem stops the checks: what comes
// after it reads the part that is wrong.

/** The group keys first: the records of the groups come from them. */
function checkGroupKeys(checker: Checker) {
    const { plan } = checker
    for (const { group, column, at } of plan.groups) {
        const key = checker.rowValue(column, `${at}.col`)
        if (group.bucket && key.type !== 'date' && key.type !== 'datetime') {
            throw new Refused(`${at}.bucket`, 'only a date column has a bucket')
        }
        checker.groupTargets.push(group.bucket ? undefined : key.target)
        if (key.type === 'money') checker.addCurrencyKey(key.currency)
    }
}

function checkFilter(checker: Checker) {
    const { base, spec } = checker.plan
    if (!spec.filter) return
    const context = new FilterContext(checker, base, { isFilter: true })
    conditionAt(evaluate(context, spec.filter, 'filter'), 'filter', 'the filter is a condition')
}

const TOTALLED = new Set(['column', 'sort', 'label', 'condition', 'detail', 'drill'])

function findCurrencies(checker: Checker) {
    const seen = new Set<string>()
    const columns = new Map(checker.plan.columns.map(plan => [formulaAt(plan), plan.column]))
    for (const { node, at, part } of formulasOf(checker.plan.spec)) {
        if (!TOTALLED.has(part)) continue
        const column = columns.get(at)
        const isTotal = Boolean(column?.aggregate) || column?.total === 'rows'
        checker.findCurrencies(node, at, isTotal, seen)
    }
}

const notASortKey = (at: string) =>
    new Refused(at, 'a running value or a percent is not a sort key')

function checkColumnLabel({ column, at }: ColumnPlan, target: SourceDefinition | undefined) {
    if (!column.labelField) return
    const labelAt = `${at}.labelField`
    if (target) checkLabelField(target, column.labelField, labelAt)
    else throw new Refused(labelAt, 'only a column that links to a record shows a label field')
}

function checkNatural({ spec, columns }: Plan, bound: ColumnPlan, type: ResultType) {
    const { column, nest, at } = bound
    if (!column.natural) return
    if (type !== 'text' && type !== 'select') {
        throw new Refused(`${at}.natural`, 'natural order is for a text column')
    }
    // A detail label puts the reader's order of the first column on the detail rows
    const isLabel = bound === columns[0] && spec.detail?.label !== undefined
    if (column.hidden || (nest > 0 && !isLabel)) {
        throw new Refused(`${at}.natural`, 'natural order is for a column a reader can sort')
    }
}

function checkDetailRows(checker: Checker) {
    const { plan } = checker
    const context = new DetailContext(checker)
    for (const { formula, column, at } of plan.sort) {
        const key = formula
            ? evaluate(context, formula, at)
            : context.column(column?.column.id ?? '', at)
        if (key.isRunning) throw notASortKey(at)
    }
    for (const bound of plan.columns) {
        const { column, nest, path, at, toneOf } = bound
        const value: Value =
            nest > 0 && path
                ? { type: path.field.type, target: path.target }
                : context.column(column.id, at)
        if (toneOf && !isCondition(value.type)) {
            throw new Refused(formulaAt(bound), "a tone's when is a condition")
        }
        checkColumnLabel(bound, value.target)
        checkNatural(plan, bound, value.type)
        plan.detailTypes.set(column.id, value.type)
    }
    const { label, open } = plan.spec.detail ?? {}
    if (label) evaluate(context, label, 'detail.label')
    if (open && evaluate(context, open, 'detail.open').type !== 'text') {
        throw new Refused('detail.open', 'open is a text: the path the row opens')
    }
}

function checkFill(level: Level) {
    const { checker, index } = level
    const { group, at } = checker.plan.groups[index - 1] ?? {}
    if (!group?.fill) return
    const target = checker.groupTargets[index - 1]
    if (!target) {
        throw new Refused(
            `${at}.fill`,
            'only a group by a link to one record shows records with no rows'
        )
    }
    if (!group.fill.where) return
    checkWhere(new FillContext(checker, target, index), group.fill.where, `${at}.fill.where`)
}

function checkGroupLabel(level: Level) {
    const { group, at } = level.checker.plan.groups[level.index - 1] ?? {}
    if (!group?.label) return
    const labelAt = `${at}.label`
    if (evaluate(new LevelContext(level), group.label, labelAt).isRunning) {
        throw new Refused(labelAt, 'a running value or a percent is not a label')
    }
    const below = recordBelow(level, group.label, labelAt)
    if (!below) return
    throw new Refused(
        below.at,
        `the label of group "${group.id}" reads the record of group "${below.group}", which is grouped inside it: a "${group.id}" row has no one "${below.group}" record`
    )
}

function checkGroupOrder(level: Level) {
    const { plan } = level.checker
    for (const { formula, column, at } of plan.sort) {
        let key: Value | undefined
        if (formula) {
            if (!level.readsOneRow(formula)) key = evaluate(new LevelContext(level), formula, at)
        } else if (column && hasGroupValue(plan, column, level.index)) {
            key = level.cell(column.column.id, column.at, new Set())
        }
        if (key?.isRunning) throw notASortKey(at)
    }
}

/** A plain value of a row has no value on a group, so it does not order the groups. */
const hasGroupValue = (plan: Plan, bound: ColumnPlan, level: number) =>
    !bound.path ||
    Boolean(bound.column.aggregate || bound.column.rollup) ||
    bound.column.total === 'rows' ||
    keyIndex(plan, bound, level) >= 0

function checkPivotCells(level: Level) {
    const { checker, index } = level
    const { pivot, groups } = checker.plan
    if (!pivot) return
    const { cell } = pivot
    const { aggregate, total } = cell.column
    if (!aggregate) return
    const value: Value = cell.path
        ? { type: cell.path.field.type }
        : evaluate(new DetailContext(checker, undefined, true), formulaOf(cell), formulaAt(cell))
    checkAggregate(aggregate, value.type, cell.scale, 'pivot.cell')
    if (total === 'rows' && index === groups.length) addedCell(checker, cell)
}

function checkOpening(level: Level) {
    const { checker } = level
    const { plan } = checker
    const { group, at } = plan.groups[level.index - 1] ?? {}
    for (const bound of plan.columns) {
        const { id } = bound.column
        const cell = partOf(group?.opening?.cells, id)
        if (!cell) continue
        const cellAt = `${at}.opening.cells.${id}`
        const value = evaluate(new LevelContext(level), cell, cellAt)
        checkInColumn(checker, bound, value, cellAt, 'an opening cell')
    }
}

function fitsParam({ param, form }: DrillPart, type: ResultType): boolean {
    const isDay = type === 'date' || type === 'datetime'
    const isChoice = type === 'text' || type === 'select' || type === 'relation'
    if (form === 'from' || form === 'to') return isDay
    if (form === 'group') return isChoice
    return param.type === 'choice' ? isChoice : isDay
}

function checkDrillPart(level: Level, part: DrillPart, isPivotCell: boolean) {
    if (!part.formula) return
    const context = new LevelContext(level, { isDrill: true, isPivotCell })
    const { type } = evaluate(context, part.formula, part.at)
    if (fitsParam(part, type)) return
    const { id, type: wanted } = part.param
    const given = type === '' ? 'nothing' : type
    throw new Refused(part.at, `this value does not fit param ${id} (${wanted}): it is ${given}`)
}

function checkDrills(level: Level) {
    for (const { levels, pivotCells } of level.checker.plan.drills) {
        const parts = levels.get(level.index)
        if (!parts) continue
        for (const part of parts) checkDrillPart(level, part, false)
        for (const part of pivotCells) checkDrillPart(level, part, true)
    }
}

function checkCondition(level: Level, node: SpecNode | undefined, at: string, name: string) {
    if (!node) return
    const value = evaluate(new LevelContext(level), node, at)
    if (value.isRunning) {
        throw new Refused(at, 'a running value or a percent is not a condition on a group')
    }
    if (!isCondition(value.type)) conditionAt(value, at, `${name} is a condition`)
    if (!level.readsOneRow(node)) return
    throw new Refused(
        at,
        `${name} reads a group's totals, keys and records, not a value of one row`
    )
}

function checkLevel(level: Level, currencies: Map<string, Currency | undefined>) {
    const { checker, index } = level
    const { plan } = checker
    checkFill(level)
    checkGroupLabel(level)
    checkGroupOrder(level)
    for (const { column, at } of plan.columns) {
        const { type, currency } = level.cell(column.id, at, new Set())
        plan.levelTypes.set(column.id, type)
        if (index === 1) currencies.set(column.id, currency)
    }
    checkPivotCells(level)
    checkOpening(level)
    checkDrills(level)
    const { group, at } = plan.groups[index - 1] ?? {}
    checkCondition(level, group?.having, `${at}.having`, 'having')
    checkCondition(level, group?.inline, `${at}.inline`, 'inline')
    checkCondition(level, group?.muted, `${at}.muted`, 'muted')
}

function checkBlankTexts({ columns, levelTypes }: Plan) {
    for (const { column, at } of columns) {
        if (column.blankText === undefined || !column.detail) continue
        const type = levelTypes.get(column.id) ?? ''
        // A figure shows on the subtotal of a group too, and only a name shows on the group alone
        if (type === '' || !isFigure(type)) continue
        throw new Refused(
            `${at}.blankText`,
            'a column blank on detail rows has a blank text only when it names the group'
        )
    }
}

function checkRunValues(checker: Checker) {
    const { plan } = checker
    const { columns, header = [] } = plan.spec
    for (const [i, { heading }] of columns.entries()) {
        if (heading) checkRunValue(checker, heading, `columns.${i}.heading`, 'a heading')
    }
    for (const [i, { showWhen }] of columns.entries()) {
        if (!showWhen) continue
        checkRunCondition(checker, showWhen, `columns.${i}.showWhen`, "a column's showWhen")
    }
    for (const { group, at } of plan.groups) {
        const { labelValue, labelBucket } = group.opening ?? {}
        if (!labelValue) continue
        const { type } = checkRunValue(
            checker,
            labelValue,
            `${at}.opening.labelValue`,
            "an opening row's label value"
        )
        if (labelBucket && type !== 'date') {
            throw new Refused(
                `${at}.opening.labelBucket`,
                'a labelBucket needs a labelValue that is a day'
            )
        }
    }
    for (const [i, { value }] of header.entries()) {
        checkRunValue(checker, value, `header.${i}.value`, "a header line's value", true)
    }
}

function checkOptions(checker: Checker) {
    for (const { from, at, source } of checker.plan.options.values()) {
        const isLinked = true
        if (from.labelFormula) {
            const labelAt = `${at}.labelFormula`
            const context = new FilterContext(checker, source, { isLinked })
            if (evaluate(context, from.labelFormula, labelAt).type !== 'text') {
                throw new Refused(labelAt, 'a label formula gives text')
            }
        }
        if (from.where) {
            const context = new FilterContext(checker, source, { isFilter: true, isLinked })
            checkWhere(context, from.where, `${at}.where`)
        }
    }
}

/** A checker for a definition that `checkTypes` accepted. It knows the records of the groups and the keys of the currencies. */
export function checkerOf(plan: Plan): Checker {
    const checker = new Checker(plan)
    checkGroupKeys(checker)
    findCurrencies(checker)
    return checker
}

/** Refuses a column that reads the rows before its own, or the detail label `label` in place of it, as a sort key of a reader. */
export function checkReaderSort(
    plan: Plan,
    column: ColumnPlan,
    label: SpecNode | undefined,
    at: string
) {
    const context = new DetailContext(checkerOf(plan))
    const { isRunning } = label
        ? evaluate(context, label, 'detail.label')
        : context.column(column.column.id, at)
    if (isRunning) throw notASortKey(at)
}

/** Checks the types of a definition that `bind` accepted, and writes the types of its cells in the plan. */
export function checkTypes(plan: Plan) {
    const checker = new Checker(plan)
    checkGroupKeys(checker)
    checkFilter(checker)
    findCurrencies(checker)
    checkDetailRows(checker)
    const currencies = new Map<string, Currency | undefined>()
    for (let index = 0; index <= plan.groups.length; index++) {
        checkLevel(new Level(checker, index), currencies)
    }
    checkBlankTexts(plan)
    if (plan.spec.layout?.length) new LayoutChecker(checker, currencies).check()
    checkRunValues(checker)
    checkOptions(checker)
}
