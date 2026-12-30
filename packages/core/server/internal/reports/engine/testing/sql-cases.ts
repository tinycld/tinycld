import {
    addMonths,
    dayOf,
    dayOfInstant,
    fiscalPeriod,
    fiscalYear,
    utcDay,
} from '@tinycld/core/server/internal/reports/engine/sql/days'
import {
    alias,
    type Expression,
    rowsSql,
    type Statement,
    sql,
    statement,
    storedSql,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    add,
    divide,
    multiply,
    percent,
    round,
    subtract,
} from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { foldText, naturalText } from '@tinycld/core/server/internal/reports/engine/sql/text'
import { naturalKey } from '@tinycld/core/shared/internal/reports/natural'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'

// The values of the SQL functions of the engine. A unit test runs them in the SQLite of Node, and another test in the
// SQLite of the server, which is older.

export interface SqlCase {
    name: string
    statement: Statement
    want: Value | { code: string }
}

const v = alias('v')
const select = (value: Expression, source = rowsSql`SELECT 1 AS one`): Statement =>
    statement([{ name: v, rows: source }], sql`SELECT ${value} AS value FROM ${v}`)

const UTC_DAYS: [instant: string | null, day: string | null][] = [
    ['2026-03-01T00:00:00.000Z', '2026-03-01'],
    ['2026-02-28T23:59:59.999Z', '2026-02-28'],
    ['1969-12-31T23:59:59.999Z', '1969-12-31'],
    [null, null],
]

const tooLarge = { code: 'amount_too_large' }
const MOST = sql`9223372036854775807`

type NumberCase = [a: Value, b: Value, scale: number, want: Value]

const DIVISIONS: NumberCase[] = [
    [10, 2, 0, 5],
    [5, 2, 0, 3],
    [-5, 2, 0, -3],
    [5, -2, 0, -3],
    [4, 3, 0, 1],
    [1, 3, 2, 0.33],
    [-2, 3, 2, -0.67],
    [1234, 5000, 4, 0.2468],
    [1, 8, 2, 0.13],
    [1, 7, 6, 0.142857],
    // Each digit is exact also for the largest amount that core stores
    [9007199254740991, 2, 0, 4503599627370496],
    [1, 9007199254740991, 6, 0],
    [9007199254740990, 9007199254740991, 6, 1],
    [7, 0, 2, 0],
    [7.5, 2, 1, 3.8],
    [2.5, 1, 0, 3],
    [1.5, 0, 0, 0],
    [null, 2, 0, null],
    [2, null, 0, null],
]
const PERCENTAGES: NumberCase[] = [
    [25, 100, 1, 25],
    [1, 3, 1, 33.3],
    [-1, 3, 0, -33],
    [0.5, 2, 1, 25],
    [5, 0, 2, null],
    [5, null, 1, null],
    [null, 5, 1, null],
]
const ROUNDINGS: [x: Value, scale: number, want: Value][] = [
    [1234, 2, 1234],
    [2.345, 2, 2.35],
    // The rounding of the forms and of the export: `round` of SQLite gives 1
    [1.005, 2, 1.01],
    [500.4999999999999, 0, 501],
    [2.5, 0, 3],
    [-2.5, 0, -3],
    [-0.4, 0, 0],
    [0.1234565, 6, 0.123457],
    [null, 0, null],
]
const MONTHS: [day: Value, months: Value, want: Value][] = [
    ['2026-01-31', 1, '2026-02-28'],
    ['2024-01-31 00:00:00.000Z', 1, '2024-02-29'],
    ['2026-03-15', -3, '2025-12-15'],
    ['2026-03-31', 12, '2027-03-31'],
    ['2026-03-31', null, '2026-03-31'],
    ['', 1, null],
]
const FISCAL: [day: Value, start: number, year: Value, period: Value][] = [
    ['2026-01-15', 1, 2026, 1],
    ['2026-12-31', 1, 2026, 12],
    ['2026-06-30', 7, 2026, 12],
    ['2026-07-01 08:00:00.000Z', 7, 2027, 1],
    ['2025-12-01', 4, 2026, 9],
    ['', 7, null, null],
    [null, 7, null, null],
]
// `date` of SQLite reads each of these but the first as some day
const DAYS: [text: Value, want: Value][] = [
    ['2026-02-28T10:00', '2026-02-28'],
    ['2026-02-31', null],
    ['now', null],
    ['2460000', null],
    ['12:00', null],
    [2026, null],
]
const TEXTS = ['A-02', 'Bin 007x', 'Straße', 'ÉTAGÈRE', '', `x${'9'.repeat(120)}`]

const ARITHMETIC = { '+': add, '-': subtract, '*': multiply }
const SUMS: [a: Value, sign: keyof typeof ARITHMETIC, b: Value, want: Value][] = [
    [2, '+', 3, 5],
    [2, '-', 3, -1],
    [2, '*', 3, 6],
    [0.5, '+', 1, 1.5],
    // An amount that was a real number before stays one
    [1e20, '*', 2, 2e20],
    [null, '+', 1, null],
]
const ones = (count: number) => Array.from({ length: count }, () => 1)
const mostAmounts = Array.from({ length: 999 }, () => sql`9007199254740991`)
const WHOLE_LIMITS: [name: string, value: Expression, want: Value | { code: string }][] = [
    ['the largest integer less itself', subtract(MOST, MOST), 0],
    ['a sum past the largest integer', add(MOST, 1), tooLarge],
    ['a difference past the smallest integer', subtract(sql`-${MOST}`, 2), tooLarge],
    ['a product past the largest integer', multiply(MOST, 2), tooLarge],
    // The last step is a real number, and the step before it was not
    ['a sum of a sum past the largest integer', add(add(MOST, 1), 0.5), tooLarge],
    ['a sum that comes back from past the largest integer', add(MOST, 1, -1), tooLarge],
    // With a real term, the sum is a real number and no failure
    ['a sum with a real term past the largest integer', add(MOST, MOST, 0.5), 2 ** 64],
    ['a sum of 5 terms', add(1, 2, 4, 8, 16), 31],
    ['a sum of 1,000 terms', add(...ones(999), 7), 1006],
    ['a long sum with nothing in one term', add(...ones(249), null), null],
    ['a long sum past the largest integer', add(...ones(249), MOST), tooLarge],
    ['a product of 250 terms', multiply(...ones(249), 7), 7],
    // The first groups are past the largest real number, and SQLite has no value for that times 0
    ['a product past all numbers, times 0', multiply(...mostAmounts.slice(0, 32), 0), tooLarge],
    ['a product of nothing, past all numbers', multiply(...mostAmounts, null), null],
    // From left to right, no sum is too large here. The second group alone is
    ['a group of a sum', add(sql`-${MOST}`, 1, 1, 1, MOST, 1), tooLarge],
    // An amount of a record is a safe integer, and a formula has at most 1,000 parts, so no group of amounts is too large
    ['a sum of 999 of the largest amounts', sql`typeof(${add(...mostAmounts)})`, 'integer'],
]

const NEW_YORK: Zone['changes'] = [
    [Date.parse('2025-11-02T06:00Z'), -300],
    [Date.parse('2026-03-08T07:00Z'), -240],
    [Date.parse('2026-11-01T06:00Z'), -300],
]
const INSTANTS: [instant: string | null, changes: Zone['changes'], want: Value][] = [
    // The night of the change in March: the day starts at 05:00, and the next one at 04:00
    ['2026-03-08T04:59:59.999Z', NEW_YORK, '2026-03-07'],
    ['2026-03-08T05:00Z', NEW_YORK, '2026-03-08'],
    ['2026-03-09T03:59:59.999Z', NEW_YORK, '2026-03-08'],
    ['2026-03-09T04:00Z', NEW_YORK, '2026-03-09'],
    ['2026-11-02T04:59Z', NEW_YORK, '2026-11-01'],
    ['2026-11-02T05:00Z', NEW_YORK, '2026-11-02'],
    // The first offset also holds before it, and the last one after it
    ['1960-07-01T04:30Z', NEW_YORK, '1960-06-30'],
    ['2040-07-01T05:00Z', NEW_YORK, '2040-07-01'],
    ['1969-12-31T23:59:59.999Z', [], '1969-12-31'],
    ['1970-01-01T00:00Z', [], '1970-01-01'],
    ['2026-01-01T22:00Z', [[0, 180]], '2026-01-02'],
    [null, NEW_YORK, null],
]

const lines = rowsSql`SELECT 8 AS amount, 2 AS part UNION ALL SELECT 1, 1 UNION ALL SELECT NULL, 1`
const amount = sql`${v}.amount`

export const sqlCases: SqlCase[] = [
    ...DIVISIONS.map(([a, b, scale, want]) => ({
        name: `${a} / ${b} at ${scale}`,
        statement: select(divide(a, b, scale)),
        want,
    })),
    ...PERCENTAGES.map(([part, whole, scale, want]) => ({
        name: `${part} of ${whole} in percent at ${scale}`,
        statement: select(percent(part, whole, scale)),
        want,
    })),
    ...ROUNDINGS.map(([x, scale, want]) => ({
        name: `${x} rounded at ${scale}`,
        statement: select(round(x, scale)),
        want,
    })),
    ...MONTHS.map(([day, months, want]) => ({
        name: `${day} and ${months} months`,
        statement: select(addMonths(day, months)),
        want,
    })),
    ...FISCAL.flatMap(([day, start, year, period]) => [
        {
            name: `the fiscal year of ${day} from month ${start}`,
            statement: select(fiscalYear(day, start)),
            want: year,
        },
        {
            name: `the fiscal period of ${day} from month ${start}`,
            statement: select(fiscalPeriod(day, start)),
            want: period,
        },
    ]),
    ...DAYS.map(([text, want]) => ({
        name: `the day of ${text}`,
        statement: select(dayOf(text)),
        want,
    })),
    ...TEXTS.map(text => ({
        name: `the natural key of ${text.slice(0, 20)}`,
        statement: select(naturalText(text)),
        want: naturalKey(text),
    })),
    { name: 'the natural key of null', statement: select(naturalText(null)), want: null },
    { name: 'the natural key of a number', statement: select(naturalText(2.5)), want: '012.015' },
    { name: 'a fold', statement: select(foldText('STRASSE ß')), want: 'strasse ss' },
    {
        name: 'a percentage past the largest integer',
        statement: select(percent(MOST, 1, 0)),
        want: tooLarge,
    },
    {
        name: 'a real quotient past the largest integer',
        statement: select(divide(1e30, 2, 0)),
        want: tooLarge,
    },
    {
        name: 'a total past the largest integer',
        statement: select(
            sql`sum(${amount})`,
            rowsSql`SELECT 9223372036854775807 AS amount UNION ALL SELECT 1`
        ),
        want: tooLarge,
    },
    // JavaScript has no such integer
    {
        name: 'an amount past the largest integer of JavaScript',
        statement: select(sql`9007199254740993`),
        want: tooLarge,
    },
    {
        name: 'a function in a function',
        statement: select(divide(divide(7, 2, 0), percent(1, 2, 0), 2)),
        want: 0.08,
    },
    // The arguments are in a subquery, and the aggregate is still of the rows around it
    {
        name: 'the quotient of two totals',
        statement: select(divide(sql`sum(${amount})`, sql`count(${amount})`, 1), lines),
        want: 4.5,
    },
    {
        name: 'the percentage of two totals',
        statement: select(percent(sql`sum(${amount})`, sql`sum(${v}.part)`, 0), lines),
        want: 225,
    },
    ...SUMS.map(([a, sign, b, want]) => ({
        name: `${a} ${sign} ${b}`,
        statement: select(ARITHMETIC[sign](a, b)),
        want,
    })),
    ...WHOLE_LIMITS.map(([name, value, want]) => ({ name, statement: select(value), want })),
    ...INSTANTS.map(([instant, changes, want]) => ({
        name: `the day of ${instant} with ${changes.length} changes`,
        statement: select(dayOfInstant(instant === null ? null : Date.parse(instant), { changes })),
        want,
    })),
    ...UTC_DAYS.map(([instant, want]) => ({
        name: `the day in UTC of ${instant}`,
        statement: select(sql`${utcDay(storedSql`${instant && Date.parse(instant)}`)}`),
        want,
    })),
]
