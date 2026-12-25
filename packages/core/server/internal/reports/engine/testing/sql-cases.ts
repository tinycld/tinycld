import {
    addMonths,
    dayOf,
    fiscalPeriod,
    fiscalYear,
} from '@tinycld/core/server/internal/reports/engine/sql/days'
import {
    alias,
    type Expression,
    rowsSql,
    type Statement,
    sql,
    statement,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { divide, percent, round } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { foldText, naturalText } from '@tinycld/core/server/internal/reports/engine/sql/text'
import { naturalKey } from '@tinycld/core/shared/internal/reports/natural'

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
]
