import {
    type Expression,
    type ExpressionPart,
    type Stored,
    sql,
    storedSql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'

// Days in SQL. A day is a text `YYYY-MM-DD`. What is no day, such as an empty text, gives null.

const DAY = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'

/** The day that a text starts with. `date` alone also reads `now` and a number, and makes March 3 of February 31. */
export const dayOf = (text: ExpressionPart): Expression =>
    sql`(SELECT CASE WHEN d GLOB ${DAY} AND date(d, '+0 days') = d THEN d END
        FROM (SELECT substr(${text}, 1, 10) AS d))`

const MINUTE = 60_000
const DAY_MS = 24 * 60 * MINUTE

/** The minutes that the clock is ahead at the instant `x` of the row around it: a search in halves of the changes. */
function offsetAt(changes: Zone['changes'], from: number, to: number): Expression {
    const middle = (from + to) >> 1
    if (middle === from) return sql`${changes[from]?.[1] ?? 0}`
    return sql`CASE WHEN x < ${changes[middle]?.[0] ?? 0} THEN ${offsetAt(changes, from, middle)}
        ELSE ${offsetAt(changes, middle, to)} END`
}

/** The day that the clock of the reader shows at an instant, which is a number of milliseconds. `dayBounds` is its inverse. */
export function dayOfInstant(instant: ExpressionPart, { changes }: Pick<Zone, 'changes'>) {
    // A change that keeps the offset has no effect
    const real = changes.filter(([, offset], i) => i === 0 || offset !== changes[i - 1]?.[1])
    // The remainder of a negative number is negative, and 1969 has days too
    return sql`(SELECT date((y - (y % ${DAY_MS} + ${DAY_MS}) % ${DAY_MS}) / 1000, 'unixepoch')
        FROM (SELECT x + ${MINUTE} * (${offsetAt(real, 0, real.length)}) AS y FROM (SELECT ${instant} AS x)))`
}

/** The day in UTC of a stored instant. It cannot fail, so it may stand inside the barrier. */
export const utcDay = (instant: Stored): Stored =>
    storedSql`date((${instant} - (${instant} % ${DAY_MS} + ${DAY_MS}) % ${DAY_MS}) / 1000, 'unixepoch')`

/** The day `months` later. The last day of a shorter month takes the place of a day that this month does not have. */
export const addMonths = (day: ExpressionPart, months: ExpressionPart): Expression =>
    sql`date(${dayOf(day)}, CAST(coalesce(${months}, 0) AS INTEGER) || ' months', 'floor')`

function checkStart(startMonth: number) {
    if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)
        throw new RangeError('the first month of a fiscal year is from 1 to 12')
}

/** The year in which the fiscal year of the day ends. */
export function fiscalYear(day: ExpressionPart, startMonth: number): Expression {
    checkStart(startMonth)
    // With a start in January, no month is in the next fiscal year
    const from = startMonth === 1 ? 13 : startMonth
    return sql`(SELECT CAST(strftime('%Y', d) AS INTEGER) + (CAST(strftime('%m', d) AS INTEGER) >= ${from})
        FROM (SELECT ${dayOf(day)} AS d))`
}

/** The month of the fiscal year, from 1 to 12. */
export function fiscalPeriod(day: ExpressionPart, startMonth: number): Expression {
    checkStart(startMonth)
    return sql`((CAST(strftime('%m', ${dayOf(day)}) AS INTEGER) + ${12 - startMonth}) % 12 + 1)`
}
