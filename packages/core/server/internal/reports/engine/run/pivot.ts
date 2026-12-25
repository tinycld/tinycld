import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    compilePivotValues,
    PIVOT,
    type PivotValue,
} from '@tinycld/core/server/internal/reports/engine/compile/pivot'
import { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { bucketsOf } from '@tinycld/core/server/internal/reports/engine/run/buckets'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    BLANK,
    firstLabel,
    plainText,
    type RowLabel,
    typedLabel,
} from '@tinycld/core/server/internal/reports/engine/run/labels'
import { labelOfPlan, type RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'
import type { PivotPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

/** One column of a pivot, with its heading. */
export interface PivotColumn extends PivotValue {
    readonly label: RowLabel
}

export interface PivotColumns {
    readonly plan: PivotPlan
    readonly columns: readonly PivotColumn[]
    /** How many more columns there would be without the limit. */
    readonly leftOut: number
}

const keyOf = (value: CellValue | undefined) =>
    typeof value === 'boolean' ? Number(value) : (value ?? null)

function labelOf(facts: RunFacts, { pivot, path }: PivotPlan, value: PivotValue): RowLabel {
    const { key, currency } = value
    const { type, options } = path.field
    if (pivot.bucket) {
        const label = plainText(key)
        return label === BLANK ? { label } : { label, labelType: pivot.bucket, labelValue: key }
    }
    if (type !== 'money') return { label: firstLabel(key, type, options) }
    const code = currency === undefined ? facts.currencyOf(path.source) : currency
    return typedLabel(key, type, code ?? '')
}

/** Each period of the range is a column, also one that no row is in. */
function columnsOfRange(facts: RunFacts, { pivot, most }: PivotPlan) {
    const range = pivot.range && facts.params.get(pivot.range)
    if (!pivot.bucket || !range || !('from' in range) || !range.from || !range.to) return
    return bucketsOf(pivot.bucket, range, facts.fiscalStart, most)
}

/** The columns come from all rows of the report: the limit of the rows never takes one away. */
export async function readPivot(facts: RunFacts): Promise<PivotColumns | undefined> {
    const { pivot: plan } = facts.plan
    if (!plan) return
    const columnOf = (value: PivotValue) => ({ ...value, label: labelOf(facts, plan, value) })
    const periods = columnsOfRange(facts, plan)
    if (periods) {
        const { keys, count } = periods
        return { plan, columns: keys.map(key => columnOf({ key })), leftOut: count - keys.length }
    }
    const { statement, label, hasCode } = await withFacts(() =>
        compilePivotValues(new ReportRows(facts.plan, facts.tables, facts), plan)
    )
    const rows = await facts.all<RawRow>(statement)
    const columns = await withFacts(() =>
        rows.slice(0, plan.most).map(row => {
            const code = row[PIVOT.code] ?? null
            const currency = code === null ? null : String(code)
            const value = { key: keyOf(row[PIVOT.key]), ...(hasCode && { currency }) }
            return label ? { ...value, label: labelOfPlan(facts, label, row) } : columnOf(value)
        })
    )
    const found = Number(rows[0]?.[PIVOT.found] ?? 0)
    return { plan, columns, leftOut: Math.max(found - plan.most, 0) }
}
