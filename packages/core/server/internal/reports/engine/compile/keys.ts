import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import type { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import type { Code, SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    dayOf,
    dayOfInstant,
    fiscalYear,
} from '@tinycld/core/server/internal/reports/engine/sql/days'
import {
    alias,
    type Expression,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { GroupPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecGroup } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import { isNumeric } from '@tinycld/core/shared/internal/reports/definition/values'

// What the rows are grouped by: the key of each group level, then the currencies that the totals are apart for.

export type CurrencyKey = Exclude<Code, { source: SourceDefinition }>

/** The name of the key of the group `i`, from 0. */
export const keyName = (i: number) => `key${i}`
export const currencyName = (i: number) => `cur${i}`

/** The names of the keys of a row on this level. */
export const levelNames = (level: number, currencies: number) => [
    ...Array.from({ length: level }, (_, i) => keyName(i)),
    ...Array.from({ length: currencies }, (_, i) => currencyName(i)),
]

export const listOf = (names: readonly string[]): Expression =>
    sql.join(
        names.map(name => sql`${alias(name)}`),
        ', '
    )

/**
 * The names in two sets of rows are the same, also where both are blank. With the `+` the second one has no column type, and
 * only then SQLite makes an index on the first set. Without it, each row reads the whole set.
 */
export function isSame(pairs: readonly (readonly [string, string])[]): Expression {
    if (pairs.length === 0) return sql`1`
    return sql.join(
        pairs.map(([a, b]) => sql`${alias(a)} IS +${alias(b)}`),
        ' AND '
    )
}

export type Bucket = NonNullable<SpecGroup['bucket']>

/** The period of a day, as `2026-03` or `2026-Q1`. */
function bucketOf(bucket: Bucket, day: Expression, fiscalStart: number) {
    switch (bucket) {
        case 'day':
            return day
        case 'month':
            return sql`substr(${day}, 1, 7)`
        case 'year':
            return sql`substr(${day}, 1, 4)`
        case 'quarter':
            return sql`(SELECT substr(d, 1, 4) || '-Q' || ((CAST(substr(d, 6, 2) AS INTEGER) + 2) / 3) FROM (SELECT ${day} AS d))`
        case 'fiscalYear':
            return fiscalYear(day, fiscalStart)
    }
}

function dayOfValue({ type, fragment: value }: SqlValue, { zone }: Facts): Expression {
    if (type === 'datetime') return dayOfInstant(value, zone)
    return type === 'date' ? value : dayOf(value)
}

/** The period of a value that has a day. A fiscal year is a number. */
export const bucketed = (value: SqlValue, bucket: Bucket, facts: Facts): SqlValue => ({
    type: bucket === 'fiscalYear' ? 'number' : 'text',
    fragment: bucketOf(bucket, dayOfValue(value, facts), facts.fiscalStart),
})

function keyOf(rows: ReportRows, { group, column }: GroupPlan): SqlValue {
    const value = rows.cell(column)
    if (group.bucket) return bucketed(value, group.bucket, rows.facts)
    // The rows of a blank key pass to the group above it, and an empty text is a blank key too
    if (group.blank !== 'skip' || isNumeric(value.type)) return value
    return { ...value, fragment: sql`NULLIF(${value.fragment}, '')` }
}

export interface RowKeys {
    readonly groups: readonly SqlValue[]
    readonly currencies: readonly CurrencyKey[]
}

/** The keys of the rows. The order of the currencies is the same in each statement of a report. */
export function keysOf(rows: ReportRows): RowKeys {
    rows.findCurrencies()
    const groups = rows.plan.groups.map(group => keyOf(rows, group))
    rows.checker.groupTargets.push(...groups.map(({ target }) => target))
    return { groups, currencies: [...rows.currencyKeys.values()] }
}
