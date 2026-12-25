import {
    type LabelPlan,
    labelPlanOf,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { bucketed } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import { readPath } from '@tinycld/core/server/internal/reports/engine/compile/place'
import type { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { Select } from '@tinycld/core/server/internal/reports/engine/compile/select'
import { labelKey } from '@tinycld/core/server/internal/reports/engine/compile/shown'
import type { SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { KeyValue } from '@tinycld/core/server/internal/reports/engine/run/paging'
import {
    alias,
    type Name,
    type Statement,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { requireField } from '@tinycld/core/shared/internal/reports/definition/paths'
import type { PivotPlan } from '@tinycld/core/shared/internal/reports/definition/plan'

// The columns of a pivot: a first statement finds the values that the rows have, and each value is a column of the totals.

/** The value of one column of a pivot. */
export interface PivotValue {
    readonly key: KeyValue
    /** Of an amount with a currency of its own: 300 USD and 300 EUR are two columns. */
    readonly currency?: string | null
}

export const PIVOT = { key: 'pk', code: 'pkc', found: 'found' } as const

export interface PivotValuesPlan {
    readonly statement: Statement
    /** For a pivot over a link. */
    readonly label?: LabelPlan
    readonly hasCode: boolean
}

/** The value of a row that chooses its column, and the currency of an amount that has its own. */
export function pivotKeyOf(rows: ReportRows, { pivot, path }: PivotPlan) {
    const value = readPath(rows.rows, path)
    if (pivot.bucket) return { value: bucketed(value, pivot.bucket, rows.facts) }
    const { code, type, fragment } = value
    // A blank text and no linked row are one column, not two
    if (type === 'text') return { value: { ...value, fragment: sql`coalesce(${fragment}, '')` } }
    return { value, code: type === 'money' && code && 'id' in code ? code.fragment : undefined }
}

/** The records that the values name, with the label of each. */
function recordsOf(rows: ReportRows, { path, pivot }: PivotPlan, values: Name) {
    const { target } = path
    // A period and an amount have no record
    if (!target) return
    const ids = alias(PIVOT.key)
    const records = rows.addRows(target.key, { name: values, ids, backField: 'id' })
    const field = requireField(target, 'id', '')
    const own = readPath(records, {
        hops: [],
        field,
        source: target,
        target,
        endsAtLink: false,
    })
    const value: SqlValue = {
        ...own,
        fragment: sql`${ids}`,
        label: chosen => labelOf(own, pivot.labelField ?? chosen),
    }
    return { value, join: sql`LEFT JOIN ${records.name} ON ${records.id([])} = ${ids}` }
}

function labelOf({ label }: SqlValue, chosen: string | undefined): SqlValue {
    if (label) return label(chosen)
    throw new Error('a record has a label')
}

/** The values that the rows have, in the order of the columns: at most `most`, and one more when there are others. */
export function compilePivotValues(rows: ReportRows, plan: PivotPlan): PivotValuesPlan {
    const { value, code } = pivotKeyOf(rows, plan)
    const values = rows.names.next('s')
    const found = new Select()
    found.add(PIVOT.key, value.fragment)
    const key = sql`${alias(PIVOT.key)}`
    const select = new Select()
    select.add(PIVOT.key, key)
    // A record comes in the order of the labels, then of the ids. A value with no record is the last one
    const isBlank = sql`(${key} IS NULL)`
    const order = [isBlank, key]
    if (code) {
        found.add(PIVOT.code, code)
        const currency = sql`${alias(PIVOT.code)}`
        select.add(PIVOT.code, currency)
        order.unshift(sql`(${currency} IS NULL)`, currency)
    }
    select.add(PIVOT.found, sql`sum(1) OVER ()`)
    const records = recordsOf(rows, plan, values)
    const label = records && labelPlanOf(select, records.value, 'lab')
    if (records) {
        const { fragment } = labelKey(records.value)
        order.splice(1, 0, sql`(${fragment} IS NULL)`, fragment)
    }
    const { sources, steps, from, where } = rows.finish()
    steps.push({
        name: values,
        select: sql`SELECT DISTINCT ${found.list} FROM ${from} WHERE ${where}`,
    })
    const ordered = sql`ORDER BY ${sql.join(order, ', ')} LIMIT ${plan.most + 1}`
    const all = sql`SELECT ${select.list} FROM ${values} ${records?.join ?? sql``} ${ordered}`
    return { label, hasCode: code !== undefined, statement: statement(sources, all, steps) }
}
