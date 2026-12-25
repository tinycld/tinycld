import type {
    DrillCells,
    DrillValues,
    OpenDrills,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import { type Days, daysOfBucket } from '@tinycld/core/server/internal/reports/engine/run/buckets'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import type { PivotColumns } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import type { RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type {
    DrillPart,
    PivotPlan,
    Plan,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type {
    CellValue,
    DrillParams,
    DrillTarget,
} from '@tinycld/core/shared/internal/reports/types'

// A figure of a group opens another report with the rows that it is made of. The statement computes the values for the params
// of that report beside the figure. The other report runs later, with the rights of its reader.

/** The reports among these that the reader can open, by their keys. */
export type DrillTargets = (reports: readonly string[]) => Promise<ReadonlyMap<string, DrillTarget>>

/** The drills of the columns that show, when the reader can open their report. */
export interface RunDrills {
    readonly open: OpenDrills
    /** By the id of the column. */
    readonly targets: ReadonlyMap<string, DrillTarget>
    /** The columns whose figures in the columns of the pivot open a report too. */
    readonly inPivot: ReadonlySet<string>
    /** The params as the run was given them. */
    readonly given: ReadonlyMap<string, unknown>
}

/** The params as they were posted, else their defaults, else null: a preset stays a preset in the other report. */
function givenParams({ spec }: Plan, posted: Readonly<Record<string, unknown>>) {
    return new Map(
        (spec.params ?? []).map(({ id, type, default: other }) => {
            const value = (Object.hasOwn(posted, id) ? posted[id] : other) ?? null
            // The link to a report reads a number alone as units, and here it is cents
            const isCents = type === 'amount' && typeof value === 'number'
            return [id, isCents ? { amount: value, currency: '' } : value]
        })
    )
}

const conditionsOf = (node: SpecNode): readonly SpecNode[] =>
    node.op === 'and' ? (node.args ?? []).flatMap(conditionsOf) : [node]

/** The param whose whole period the `between` has. With another first or last day, the days of the param are not those of the rows. */
function periodOfLimits([first, last]: readonly SpecNode[]): string | undefined {
    if (!last) return first?.bound ? undefined : first?.param
    const isWhole = first?.bound === 'from' && last.bound === 'to' && first.param === last.param
    return isWhole ? first.param : undefined
}

/** The param with the period of the pivot, or the one that the filter keeps the same date in. */
function periodOf({ spec }: Plan, { path, range }: PivotPlan['pivot']): string | undefined {
    if (range || !spec.filter) return range
    const isSame = ({ path: read }: SpecNode) => JSON.stringify(read) === JSON.stringify(path)
    const periods = conditionsOf(spec.filter).map(({ op, args: [date, ...limits] = [] }) =>
        op === 'between' && date && isSame(date) ? periodOfLimits(limits) : undefined
    )
    return periods.find(period => period !== undefined)
}

/** The days of each column of the pivot, inside the period of the report. The column of a blank date has none. */
function pivotDays(facts: RunFacts, { plan: { pivot }, columns }: PivotColumns) {
    const { bucket } = pivot
    const range = periodOf(facts.plan, pivot)
    const param = range ? facts.params.get(range) : undefined
    const { from = '', to = '' } = param && 'from' in param ? param : {}
    const cut = (days: Days): Days => ({
        from: from > days.from ? from : days.from,
        to: to && to < days.to ? to : days.to,
    })
    return columns.map(({ key }) => {
        const days = bucket && daysOfBucket(bucket, key, facts.fiscalStart)
        return days && cut(days)
    })
}

export async function readDrills(
    facts: RunFacts,
    {
        posted,
        left,
        targets,
        pivot,
    }: {
        posted: Readonly<Record<string, unknown>>
        left: ReadonlySet<string>
        targets?: DrillTargets
        pivot?: PivotColumns
    }
): Promise<RunDrills | undefined> {
    const shown = facts.plan.drills.filter(({ column: { column } }) => !left.has(column.id))
    if (shown.length === 0 || !targets) return
    const found = await targets([...new Set(shown.map(({ drill }) => drill.report))])
    const plans = shown.filter(({ drill }) => found.has(drill.report))
    if (plans.length === 0) return
    return {
        open: { plans, days: pivot ? pivotDays(facts, pivot) : [] },
        targets: new Map(
            plans.flatMap(({ column, drill }) => {
                const target = found.get(drill.report)
                return target ? [[column.column.id, target]] : []
            })
        ),
        inPivot: new Set(
            plans.flatMap(({ column, pivotCells }) =>
                pivotCells.length > 0 ? [column.column.id] : []
            )
        ),
        given: givenParams(facts.plan, posted),
    }
}

/** The day of a date or of an instant. */
function dayOf(text: string): string | undefined {
    const day = text.slice(0, 10)
    return isIsoDay(day) ? day : undefined
}

function valueOfPart({ form, param }: DrillPart, text: string): unknown {
    if (form === 'group') return [{ group: text }]
    if (param.type === 'choice') return param.multiple ? [text] : text
    return dayOf(text)
}

/** The params of the other report, or nothing when a value is blank: no report has the rows of such a figure. */
function paramsOf(
    { given }: RunDrills,
    { parts, names }: DrillValues,
    row: RawRow
): DrillParams | undefined {
    const params = new Map<string, unknown>()
    const ranges = new Map<string, Partial<Days>>()
    for (const [i, part] of parts.entries()) {
        const { id } = part.param
        if (part.copies !== undefined) {
            params.set(id, given.get(part.copies) ?? null)
            continue
        }
        const name = names[i]
        const text = String((name && row[name]) ?? '')
        if (part.form === 'from' || part.form === 'to') {
            ranges.set(id, { ...ranges.get(id), [part.form]: dayOf(text) })
            continue
        }
        const value = text === '' ? undefined : valueOfPart(part, text)
        if (value === undefined) return
        params.set(id, value)
    }
    for (const [id, { from, to }] of ranges) {
        if (!from || !to || from > to) return
        params.set(id, { from, to })
    }
    return Object.fromEntries(params)
}

// `drillCellParams` of the client reads the cell. All other cells are plain values, and so is the type of a cell
const drillCell = (params: DrillParams) => params as unknown as CellValue

/** The cells `<col>@drill` of a row. A cell of the pivot has the values of its row, and its own ones over them. */
export function drillCells(
    drills: RunDrills,
    cells: readonly DrillCells[],
    row: RawRow
): Record<string, CellValue> {
    const found: Record<string, CellValue> = {}
    for (const { plan, own, pivot } of cells) {
        const { id } = plan.column.column
        const params = paramsOf(drills, own, row)
        if (!params) continue
        found[`${id}@drill`] = drillCell(params)
        for (const [i, values] of pivot.entries()) {
            const over = paramsOf(drills, values, row)
            if (over) found[`${id}.p${i}@drill`] = drillCell({ ...params, ...over })
        }
    }
    return found
}
