import {
    type Expression,
    type ExpressionPart,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

// Days in SQL. A day is a text `YYYY-MM-DD`. What is no day, such as an empty text, gives null.

const DAY = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'

/** The day that a text starts with. `date` alone also reads `now` and a number, and makes March 3 of February 31. */
export const dayOf = (text: ExpressionPart): Expression =>
    sql`(SELECT CASE WHEN d GLOB ${DAY} AND date(d, '+0 days') = d THEN d END
        FROM (SELECT substr(${text}, 1, 10) AS d))`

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
