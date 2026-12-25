import { type Binding, blankColumn, groupAtLevel, levelOf } from './binding'
import type { DrillPart, DrillPlan } from './plan'
import type { ParamDef, SpecColumn, SpecDrill } from './schema'
import { isCopy, sorted, walk } from './walk'

type DrillValue = NonNullable<SpecDrill['pivotCells']>[string]

const PERCENTS: ReadonlySet<string | undefined> = new Set([
    'percentOfParent',
    'percentOfTotal',
    'percentOfSection',
])

const packageOf = (key: string) => key.split('.')[0]

function columnProblem({ hidden, format, formula }: SpecColumn, isFirst: boolean) {
    if (isFirst) return 'the first column labels the rows, so it opens no report'
    if (hidden) return 'a hidden column shows no figure to open'
    if (format === 'percent' || PERCENTS.has(formula?.op)) {
        return 'a percent has no rows of its own to open'
    }
    return null
}

/** The parts of a value, or null when it is not a value for this param. */
function partsOf(param: ParamDef, value: DrillValue, at: string): DrillPart[] | null {
    const { type, multiple, optionsFrom } = param
    if ('range' in value) {
        if (type !== 'dateRange') return null
        return [
            { param, form: 'from', formula: value.range.from, at: `${at}.from` },
            { param, form: 'to', formula: value.range.to, at: `${at}.to` },
        ]
    }
    if ('group' in value) {
        if (type !== 'choice' || !multiple || !optionsFrom?.group?.length) return null
        return [{ param, form: 'group', formula: value.group, at: `${at}.group` }]
    }
    if (type !== 'date' && type !== 'asOf' && type !== 'choice') return null
    return [{ param, form: 'value', formula: value, at }]
}

function bindValue(
    { plan, problems }: Binding,
    param: ParamDef,
    value: DrillValue,
    at: string
): DrillPart[] {
    let parts: DrillPart[] | null
    if (!('range' in value) && !('group' in value) && isCopy(value)) {
        const own = plan.spec.params?.find(({ id }) => id === value.param)
        if (!own) {
            problems.bad(at, `the report has no param ${value.param} to copy`)
            return []
        }
        const isEqual = own.type === param.type && Boolean(own.multiple) === Boolean(param.multiple)
        parts = isEqual ? [{ param, form: 'param', copies: own.id, at }] : null
    } else parts = partsOf(param, value, at)
    if (!parts) problems.bad(at, `this value does not fit param ${param.id} (${param.type})`)
    return parts ?? []
}

/** The keys and the days that a value reads are those of the rows that the drill opens from. */
function checkPlaces(
    { plan, problems }: Binding,
    part: DrillPart,
    level: number,
    inPivot: boolean
) {
    if (!part.formula) return
    walk(part.formula, part.at, plan.lookups, ({ groupKey, pivotBound }, at) => {
        if (groupKey) {
            const read = levelOf(plan, groupKey)
            if (read === 0) problems.bad(at, `${groupKey} is not a group of the report`)
            else if (read > level) {
                problems.bad(at, `groupKey ${groupKey} is below the level the drill opens from`)
            }
        }
        if (!pivotBound) return
        if (!inPivot) problems.bad(at, "pivotBound is read only in a drill's pivotCells")
        else if (!plan.spec.pivot?.bucket) {
            problems.bad(at, 'pivotBound needs a pivot by a bucket of a date')
        }
    })
}

function bindDrill(binding: Binding, found: DrillPlan, params: readonly ParamDef[], at: string) {
    const { plan, problems } = binding
    const { drill, column } = found
    const bindValues = (
        values: Record<string, DrillValue>,
        valuesAt: string,
        level: number,
        inPivot: boolean
    ) =>
        sorted(values).flatMap(([id, value]) => {
            const valueAt = `${valuesAt}.${id}`
            const param = params.find(one => one.id === id)
            if (!param) {
                problems.bad(valueAt, `the report ${drill.report} has no param ${id}`)
                return []
            }
            const parts = bindValue(binding, param, value, valueAt)
            for (const part of parts) checkPlaces(binding, part, level, inPivot)
            return parts
        })

    const levels = sorted(drill.levels)
    if (levels.length === 0) {
        problems.bad(`${at}.levels`, 'a drill opens from at least one group level')
    }
    for (const [id, values] of levels) {
        const levelAt = `${at}.levels.${id}`
        const level = levelOf(plan, id)
        if (level === 0) {
            problems.bad(levelAt, `${id} is not a group of the report`)
            continue
        }
        const blank = blankColumn(plan, { col: column.column.id }, level)
        if (blank) {
            problems.bad(
                levelAt,
                `column "${blank.column.id}" is blank above group "${groupAtLevel(plan, blank.blankLevel)}", so the ${id} rows have no figure to open`
            )
            continue
        }
        found.levels.set(level, bindValues(values, levelAt, level, false))
    }
    if (Object.keys(drill.pivotCells ?? {}).length === 0) return
    const pivotAt = `${at}.pivotCells`
    if (!plan.spec.pivot) problems.bad(pivotAt, 'the report has no pivot')
    else if (plan.spec.pivot.cell !== column.column.id) {
        problems.bad(pivotAt, "pivotCells goes on the pivot's cell column")
    } else if (found.levels.size > 0) {
        // One list of values serves each level, so it reads what the highest one has
        const highest = Math.min(...found.levels.keys())
        found.pivotCells = bindValues(drill.pivotCells ?? {}, pivotAt, highest, true)
    }
}

export function bindDrills(binding: Binding) {
    const { plan, problems, shipped } = binding
    for (const [i, spec] of plan.spec.columns.entries()) {
        const { drill, id } = spec
        const column = plan.byId.get(id)
        if (!drill || !column) continue
        const at = `columns.${i}.drill`
        const problem = columnProblem(spec, i === 0)
        if (problem) {
            problems.bad(at, problem)
            continue
        }
        const params = shipped.get(drill.report)
        if (!params) {
            problems.bad(`${at}.report`, `no package ships the report "${drill.report}"`)
            continue
        }
        if (packageOf(drill.report) !== packageOf(plan.spec.source)) {
            problems.bad(`${at}.report`, "a drill opens a report of the report's own package")
            continue
        }
        const found: DrillPlan = { column, drill, levels: new Map(), pivotCells: [] }
        bindDrill(binding, found, params, at)
        plan.drills.push(found)
    }
}
