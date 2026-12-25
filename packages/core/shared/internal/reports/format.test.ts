import { describe, expect, it } from 'vitest'
import {
    BLANK_LINK_LABEL,
    cellCurrency,
    cellDisplay,
    cellType,
    columnName,
    DEFAULT_DISPLAY,
    dateTimeText,
    formatReportAmount,
    formatReportPercent,
    headingText,
    mergeHidden,
    type NumberFormat,
    REPORT_AMOUNT_ERROR,
    rowLabelText,
    shownColumns,
    timeZoneWords,
    typedLabelText,
    zoneLine,
} from './format'
import { MAX_STORED_AMOUNT } from './money'
import type { ResultColumn, ResultRow } from './types'

const PLAIN: NumberFormat = {
    divideBy1000: false,
    withoutCents: false,
    negative: 'minus',
    negativeRed: false,
}
const PARENS: NumberFormat = { ...PLAIN, negative: 'parens' }
const WITHOUT_CENTS: NumberFormat = { ...PLAIN, withoutCents: true }
const THOUSANDS: NumberFormat = { ...PLAIN, divideBy1000: true }
const THOUSANDS_WITHOUT_CENTS: NumberFormat = { ...PLAIN, divideBy1000: true, withoutCents: true }
const RED: NumberFormat = { ...PLAIN, negativeRed: true }

const plain = (cents: number, format: NumberFormat = PLAIN) =>
    formatReportAmount(cents, 'USD', format, { withSymbol: false })

const row = (kind: ResultRow['kind'], cells: ResultRow['cells'] = {}): ResultRow => ({
    id: `${kind}:1`,
    kind,
    depth: 0,
    label: 'x',
    cells,
})

const MONEY: ResultColumn = {
    id: 'cost',
    label: 'Cost',
    type: 'money',
    currencyCell: 'cost@currency',
}
const FIXED: ResultColumn = { id: 'price', label: 'Price', type: 'money', currency: 'EUR' }

describe('formatReportAmount', () => {
    it('formats bare numbers, a symbol after the minus, parentheses', () => {
        expect(plain(1234567)).toBe('12,345.67')
        expect(plain(-1234567)).toBe('-12,345.67')
        expect(plain(-0.4)).toBe('0.00')
        expect(formatReportAmount(-1234567, 'USD', PLAIN, { withSymbol: true })).toBe('-$12,345.67')
        expect(plain(-1234567, PARENS)).toBe('(12,345.67)')
    })

    it('rounds once, half away from zero', () => {
        expect(plain(1234550, WITHOUT_CENTS)).toBe('12,346')
        expect(plain(-1234550, WITHOUT_CENTS)).toBe('-12,346')
        expect(plain(1234500, THOUSANDS)).toBe('12.35')
        expect(plain(1234550, THOUSANDS_WITHOUT_CENTS)).toBe('12')
    })

    it('is exact at the stored limit and refuses anything past it', () => {
        expect(plain(MAX_STORED_AMOUNT)).toBe('90,071,992,547,409.91')
        expect(plain(9007199254740949, WITHOUT_CENTS)).toBe('90,071,992,547,409')
        expect(plain(9007199254740499, THOUSANDS)).toBe('90,071,992,547.40')
        expect(plain(MAX_STORED_AMOUNT + 1)).toBe(REPORT_AMOUNT_ERROR)
        expect(plain(Number.POSITIVE_INFINITY)).toBe(REPORT_AMOUNT_ERROR)
    })

    // A float quotient misrounds next to a half near 2^53; integer-exact rounding does not.
    it('matches BigInt rounding at every half near the limit', () => {
        const reference = (cents: number, divisor: bigint) => {
            const big = BigInt(cents)
            const magnitude = big < 0n ? -big : big
            const rounded = magnitude / divisor + (2n * (magnitude % divisor) >= divisor ? 1n : 0n)
            return big < 0n ? -rounded : rounded
        }
        const group = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+$)/g, ',')
        const mismatches: string[] = []
        for (let step = -4; step <= 4; step += 1) {
            for (const base of [
                MAX_STORED_AMOUNT - 50,
                MAX_STORED_AMOUNT - 450,
                MAX_STORED_AMOUNT - 1500,
            ]) {
                const cents = base + step
                const units = reference(cents, 100n)
                const expected = units < 0n ? `-${group(-units)}` : group(units)
                const actual = plain(cents, WITHOUT_CENTS)
                if (actual !== expected) mismatches.push(`${cents}: ${actual} != ${expected}`)
            }
        }
        expect(mismatches).toEqual([])
    })
})

describe('formatReportAmount edge cases', () => {
    it('never shows a sign or parentheses for an amount that rounds to zero', () => {
        expect(plain(-49, WITHOUT_CENTS)).toBe('0')
        expect(plain(-0.4, PARENS)).toBe('0.00')
        expect(plain(-499, THOUSANDS)).toBe('0.00')
    })

    it('combines the symbol with no cents and parentheses', () => {
        const symbol = { withSymbol: true }
        expect(formatReportAmount(1234550, 'USD', WITHOUT_CENTS, symbol)).toBe('$12,346')
        expect(
            formatReportAmount(-1234550, 'USD', { ...WITHOUT_CENTS, negative: 'parens' }, symbol)
        ).toBe('($12,346)')
    })

    it('is exact at the negative stored limit', () => {
        expect(plain(-MAX_STORED_AMOUNT)).toBe('-90,071,992,547,409.91')
        expect(plain(-MAX_STORED_AMOUNT - 1)).toBe(REPORT_AMOUNT_ERROR)
    })
})

describe('formatReportPercent', () => {
    it('shows one decimal and nothing for no figure', () => {
        expect(formatReportPercent(12.345)).toBe('12.3%')
        expect(formatReportPercent(-0.05)).toBe('-0.1%')
        expect(formatReportPercent(Number.NaN)).toBe('')
    })

    it('shows the places it is given, rounding half away from zero', () => {
        expect(formatReportPercent(12.345, 2)).toBe('12.35%')
        expect(formatReportPercent(-0.005, 2)).toBe('-0.01%')
        expect(formatReportPercent(100, 2)).toBe('100.00%')
        expect(formatReportPercent(12.5, 0)).toBe('13%')
        expect(formatReportPercent(-12.5, 0)).toBe('-13%')
        expect(formatReportPercent(12.34, 1)).toBe('12.3%')
        expect(formatReportPercent(Number.NaN, 2)).toBe('')
        expect(formatReportPercent(Number.POSITIVE_INFINITY, 0)).toBe('')
    })
})

const ANIMAL: ResultColumn = {
    id: 'animal',
    label: 'Animal',
    type: 'relation',
    labelCell: 'animal@label',
}

describe('cellDisplay', () => {
    it('shows a link cell by its record’s label, never its id', () => {
        const leo = row('detail', { animal: 'r1', 'animal@label': 'Leo' })
        expect(cellDisplay(ANIMAL, leo, 'r1', PLAIN)).toEqual({
            text: 'Leo',
            align: 'left',
            isRed: false,
            isError: false,
        })
        expect(cellDisplay(ANIMAL, row('group', { 'animal@label': 'Leo' }), 'r1', PLAIN).text).toBe(
            'Leo'
        )
    })

    it('formats a typed link label as a cell of its type', () => {
        const priced: ResultColumn = {
            ...ANIMAL,
            labelType: 'money',
            labelCurrencyCell: 'animal@labelCurrency',
        }
        const eur = { animal: 'r1', 'animal@label': 150000, 'animal@labelCurrency': 'EUR' }
        expect(cellDisplay(priced, row('detail', eur), 'r1', PLAIN)).toEqual({
            text: '1,500.00',
            align: 'left',
            isRed: false,
            isError: false,
        })
        expect(cellDisplay(priced, row('subtotal', eur), 'r1', PLAIN).text).toBe('€1,500.00')
        const nameless = row('detail', { animal: 'r2', 'animal@label': '(no name)' })
        expect(cellDisplay(priced, nameless, 'r2', PLAIN).text).toBe('(no name)')
        const born: ResultColumn = { ...ANIMAL, labelType: 'date' }
        const may = row('detail', { animal: 'r1', 'animal@label': '2020-05-01' })
        expect(cellDisplay(born, may, 'r1', PLAIN).text).toBe('May 1, 2020')
        const active: ResultColumn = { ...ANIMAL, labelType: 'bool' }
        const no = row('detail', { animal: 'r1', 'animal@label': false })
        expect(cellDisplay(active, no, 'r1', PLAIN).text).toBe('No')
        const weight: ResultColumn = { ...ANIMAL, labelType: 'number' }
        const heavy = row('detail', { animal: 'r1', 'animal@label': 1900 })
        expect(cellDisplay(weight, heavy, 'r1', PLAIN).text).toBe('1,900')
    })

    it('shows (none) for a blank link on a detail row, nothing on a total row', () => {
        const blank = row('detail', { animal: null, 'animal@label': null })
        expect(cellDisplay(ANIMAL, blank, null, PLAIN).text).toBe(BLANK_LINK_LABEL)
        const unseen = row('detail', { animal: 'r9', 'animal@label': null })
        expect(cellDisplay(ANIMAL, unseen, 'r9', PLAIN).text).toBe(BLANK_LINK_LABEL)
        expect(cellDisplay(ANIMAL, row('total', { animal: null }), null, PLAIN).text).toBe('')
        expect(cellDisplay(ANIMAL, row('group'), undefined, PLAIN).text).toBe('')
    })

    it('shows a count of a link column’s records as a number on total rows', () => {
        const counted: ResultColumn = { ...ANIMAL, aggregate: 'count', totalType: 'number' }
        expect(cellDisplay(counted, row('total', { animal: 4 }), 4, PLAIN).text).toBe('4')
    })

    // R5(c): an opening cell has its column's detail type, never the total type.
    it('reads an opening row’s cell as the column’s detail type', () => {
        const counted: ResultColumn = { ...ANIMAL, aggregate: 'count', totalType: 'number' }
        expect(cellType(counted, row('opening'))).toBe('relation')
        expect(cellType(counted, row('subtotal'))).toBe('number')
        expect(
            cellDisplay(MONEY, row('opening', { cost: 1250, 'cost@currency': 'USD' }), 1250, PLAIN)
                .text
        ).toBe('12.50')
    })

    it('reads each row’s currency from its currency cell, or the fixed one', () => {
        const eur = row('detail', { cost: 500, 'cost@currency': 'EUR' })
        expect(cellCurrency(MONEY, eur)).toBe('EUR')
        expect(cellCurrency(FIXED, row('detail'))).toBe('EUR')
        expect(cellCurrency({ ...MONEY, currencyCell: undefined }, row('detail'))).toBe('')
    })

    it('shows a symbol on subtotal, computed and total rows only', () => {
        const usd = { 'cost@currency': 'USD' }
        expect(cellDisplay(MONEY, row('detail', usd), 1500, PLAIN).text).toBe('15.00')
        expect(cellDisplay(MONEY, row('group', usd), 1500, PLAIN).text).toBe('15.00')
        expect(cellDisplay(MONEY, row('subtotal', usd), 1500, PLAIN).text).toBe('$15.00')
        expect(cellDisplay(MONEY, row('computed', usd), 1500, PLAIN).text).toBe('$15.00')
        expect(cellDisplay(MONEY, row('total', usd), -1500, RED)).toEqual({
            text: '-$15.00',
            align: 'right',
            isRed: true,
            isError: false,
        })
    })

    it('shows each row in its own currency within one column', () => {
        const usd = row('subtotal', { cost: 1500, 'cost@currency': 'USD' })
        const eur = row('subtotal', { cost: 1500, 'cost@currency': 'EUR' })
        expect(cellDisplay(MONEY, usd, 1500, PLAIN).text).toBe('$15.00')
        expect(cellDisplay(MONEY, eur, 1500, PLAIN).text).toBe('€15.00')
    })

    it('marks an amount past the limit as an error cell', () => {
        expect(cellDisplay(MONEY, row('detail'), MAX_STORED_AMOUNT + 1, PLAIN)).toEqual({
            text: REPORT_AMOUNT_ERROR,
            align: 'right',
            isRed: false,
            isError: true,
        })
    })

    it('uses the total type on total rows (a count of yes/no values is a number)', () => {
        const active: ResultColumn = {
            id: 'active',
            label: 'Active',
            type: 'bool',
            totalType: 'number',
            aggregate: 'count',
        }
        expect(cellDisplay(active, row('detail'), true, PLAIN).text).toBe('Yes')
        expect(cellDisplay(active, row('detail'), false, PLAIN).text).toBe('No')
        expect(cellDisplay(active, row('total'), 1234, PLAIN)).toMatchObject({
            text: '1,234',
            align: 'right',
        })
    })

    it('labels select values, writes dates, and formats percents', () => {
        const status: ResultColumn = {
            id: 'status',
            label: 'Status',
            type: 'select',
            options: [{ value: 'open', label: 'Open' }],
        }
        expect(cellDisplay(status, row('detail'), 'open', PLAIN).text).toBe('Open')
        expect(cellDisplay(status, row('detail'), 'gone', PLAIN).text).toBe('gone')
        const day: ResultColumn = { id: 'day', label: 'Day', type: 'date' }
        expect(cellDisplay(day, row('detail'), '2026-03-05 00:00:00.000Z', PLAIN)).toMatchObject({
            text: 'Mar 5, 2026',
            align: 'left',
        })
        const share: ResultColumn = { id: 'share', label: 'Share', type: 'percent' }
        expect(cellDisplay(share, row('detail'), 25, PLAIN)).toMatchObject({
            text: '25.0%',
            align: 'right',
        })
        const ratio: ResultColumn = {
            id: 'ratio',
            label: 'Ratio',
            type: 'number',
            format: 'percent',
        }
        expect(cellDisplay(ratio, row('detail'), 12.5, PLAIN).text).toBe('12.5%')
    })

    it('prints a percent column at its scale, and at 1 place with none', () => {
        const share: ResultColumn = { id: 'share', label: 'Share', type: 'percent' }
        expect(cellDisplay({ ...share, scale: 2 }, row('total'), 100, PLAIN)).toMatchObject({
            text: '100.00%',
            align: 'right',
        })
        expect(cellDisplay({ ...share, scale: 0 }, row('total'), 100, PLAIN).text).toBe('100%')
        expect(cellDisplay(share, row('total'), 100, PLAIN).text).toBe('100.0%')
        const ratio: ResultColumn = {
            id: 'ratio',
            label: 'Ratio',
            type: 'number',
            format: 'percent',
        }
        expect(cellDisplay(ratio, row('detail'), 12.34, PLAIN).text).toBe('12.3%')
    })

    it('shows nothing for a blank cell', () => {
        expect(cellDisplay(MONEY, row('detail'), null, PLAIN).text).toBe('')
        expect(cellDisplay(MONEY, row('detail'), undefined, PLAIN).text).toBe('')
    })

    // E2: a column blank on detail rows has no cell there. It shows nothing, never
    // "(none)" (a blank link) or the record's label, of any type.
    it('shows nothing for the absent cell of a column blank on detail rows', () => {
        const no: ResultColumn = { id: 'no', label: 'No.', type: 'number' }
        expect(cellDisplay(no, row('detail', { cost: 5 }), undefined, PLAIN).text).toBe('')
        const labelled = row('detail', { 'animal@label': 'Leo' })
        expect(cellDisplay(ANIMAL, labelled, undefined, PLAIN).text).toBe('')
        expect(cellDisplay(ANIMAL, row('detail'), undefined, PLAIN).text).not.toBe(BLANK_LINK_LABEL)
        expect(cellDisplay(FIXED, row('detail'), undefined, PLAIN).text).toBe('')
    })
})

describe('typed labels', () => {
    const labelled = (extra: Partial<ResultRow>): ResultRow => ({ ...row('group'), ...extra })

    it('shows a money label in its currency, so 300 EUR and 300 USD differ', () => {
        const eur = labelled({
            label: '30000',
            labelType: 'money',
            labelValue: 30000,
            labelCurrency: 'EUR',
        })
        const usd = { ...eur, labelCurrency: 'USD' }
        expect(rowLabelText(eur, PLAIN)).toBe('€300.00')
        expect(rowLabelText(usd, PLAIN)).toBe('$300.00')
        expect(rowLabelText({ ...eur, kind: 'detail' }, PLAIN)).toBe('€300.00')
        expect(rowLabelText(eur, WITHOUT_CENTS)).toBe('€300')
    })

    it('shows a date and a yes/no label as a cell of that type', () => {
        const born = labelled({ label: '2019-02-10', labelType: 'date', labelValue: '2019-02-10' })
        expect(rowLabelText(born, PLAIN)).toBe('Feb 10, 2019')
        const no = labelled({ label: 'false', labelType: 'bool', labelValue: false })
        expect(rowLabelText(no, PLAIN)).toBe('No')
    })

    it('keeps "Total" before a subtotal row’s typed label', () => {
        const subtotal = labelled({
            kind: 'subtotal',
            label: 'Total 30000',
            labelType: 'money',
            labelValue: 30000,
            labelCurrency: 'EUR',
        })
        expect(rowLabelText(subtotal, PLAIN)).toBe('Total €300.00')
    })

    it('shows a text label, or a blank typed one, as the engine wrote it', () => {
        expect(rowLabelText(labelled({ label: 'Leo' }), PLAIN)).toBe('Leo')
        const blank = labelled({ label: '(none)', labelType: 'money', labelValue: null })
        expect(rowLabelText(blank, PLAIN)).toBe('(none)')
    })

    it('shows a pivot column over amounts by its typed heading', () => {
        const pivot = (currency: string): ResultColumn => ({
            id: 'cost.p0',
            label: '30000',
            type: 'money',
            pivot: {
                cell: 'cost',
                key: 'k',
                labelType: 'money',
                labelValue: 30000,
                labelCurrency: currency,
            },
        })
        expect(headingText(pivot('EUR'), PLAIN)).toBe('€300.00')
        expect(headingText(pivot('USD'), PLAIN)).toBe('$300.00')
        expect(headingText(MONEY, PLAIN)).toBe('Cost')
        const month: ResultColumn = {
            ...MONEY,
            label: '2026-01',
            pivot: { cell: 'cost', key: '2026-01' },
        }
        expect(headingText(month, PLAIN)).toBe('2026-01')
    })

    it('writes a bucketed group label and its subtotal in words', () => {
        const month = labelled({ label: '2026-01', labelType: 'month', labelValue: '2026-01' })
        expect(rowLabelText(month, PLAIN)).toBe('Jan 2026')
        expect(rowLabelText({ ...month, kind: 'subtotal', label: 'Total 2026-01' }, PLAIN)).toBe(
            'Total Jan 2026'
        )
        const fiscal = labelled({ label: '2027', labelType: 'fiscalYear', labelValue: 2027 })
        expect(rowLabelText(fiscal, PLAIN)).toBe('FY 2027')
    })

    it('puts the typed value of an opening row in its label template', () => {
        const opening = labelled({
            kind: 'opening',
            label: 'Balance before 2026-11',
            labelTemplate: 'Balance before {value}',
            labelType: 'month',
            labelValue: '2026-11',
        })
        expect(rowLabelText(opening, PLAIN)).toBe('Balance before Nov 2026')
        const day = labelled({ ...opening, labelType: 'date', labelValue: '2026-11-01' })
        expect(rowLabelText(day, PLAIN)).toBe('Balance before Nov 1, 2026')
        const middle = labelled({ ...opening, labelTemplate: 'Before {value} (opening)' })
        expect(rowLabelText(middle, PLAIN)).toBe('Before Nov 2026 (opening)')
        // A text value goes in as it is: "$&" and "$1" are no patterns.
        const text = labelled({ ...opening, labelType: 'text', labelValue: 'the $& and $1 audit' })
        expect(rowLabelText(text, PLAIN)).toBe('Balance before the $& and $1 audit')
        // No value on this run: the engine wrote the label without the token.
        const none = labelled({ kind: 'opening', label: 'Balance before' })
        expect(rowLabelText(none, PLAIN)).toBe('Balance before')
    })

    it('shows a bucketed label with no value as blank', () => {
        expect(typedLabelText('month', null, '', PLAIN)).toBe('')
        expect(typedLabelText('fiscalYear', null, '', PLAIN)).toBe('')
    })

    it('names a bucketed pivot column in words', () => {
        const quarter: ResultColumn = {
            id: 'cost.p0',
            label: '2026-Q1',
            type: 'money',
            pivot: { cell: 'cost', key: '2026-Q1', labelType: 'quarter', labelValue: '2026-Q1' },
        }
        expect(columnName(quarter, PLAIN)).toBe('Q1 2026')
        expect(headingText(quarter, PLAIN)).toBe('Q1 2026')
    })
})

describe('shownColumns', () => {
    const columns: ResultColumn[] = [
        { id: 'name', label: 'Name', type: 'text' },
        { id: 'cost', label: 'Cost', type: 'money' },
        { id: 'cost.p0', label: '2026-01', type: 'money', pivot: { cell: 'cost', key: '2026-01' } },
    ]

    it('hides the listed columns but never the label column', () => {
        expect(shownColumns(columns, ['cost', 'name']).map(c => c.id)).toEqual(['name', 'cost.p0'])
        expect(shownColumns(columns, DEFAULT_DISPLAY.hidden).map(c => c.id)).toEqual([
            'name',
            'cost',
            'cost.p0',
        ])
    })
})

describe('mergeHidden', () => {
    it('keeps a hidden id the listed columns do not have, and follows the listed ones', () => {
        const listed = [
            { id: 'cost', isShown: false },
            { id: 'amount', isShown: true },
        ]
        expect(mergeHidden(['cost.p9', 'amount'], listed)).toEqual(['cost.p9', 'cost'])
        expect(mergeHidden([], listed)).toEqual(['cost'])
    })
})

describe('headingText (G3)', () => {
    const column: ResultColumn = { id: 'current', label: 'Current', type: 'money', currency: 'USD' }

    it('shows a date heading in the short day form', () => {
        const dated = { ...column, heading: { value: '2026-11-08', type: 'date' as const } }
        expect(headingText(dated, DEFAULT_DISPLAY)).toBe('Nov 8, 2026')
    })

    it('shows a text heading as is', () => {
        const named = { ...column, heading: { value: 'This year', type: 'text' as const } }
        expect(headingText(named, DEFAULT_DISPLAY)).toBe('This year')
    })

    it('shows the label when there is no heading', () => {
        expect(headingText(column, DEFAULT_DISPLAY)).toBe('Current')
    })
})

describe('columnName (G3)', () => {
    it('names a column with a run heading by its label', () => {
        const column: ResultColumn = {
            id: 'current',
            label: 'Current',
            type: 'money',
            currency: 'USD',
            heading: { value: '2026-11-08', type: 'date' },
        }
        expect(columnName(column, DEFAULT_DISPLAY)).toBe('Current')
    })
})

describe('date-time cells (T1)', () => {
    const AT = '2026-11-14 22:07:00.000Z'
    const CREATED: ResultColumn = { id: 'created', label: 'Created', type: 'datetime' }
    const DAY: ResultColumn = { id: 'day', label: 'Day', type: 'date' }

    // Zone-free: each compares with dateTimeText, which holds in any test zone (R17).
    it("shows a date-time cell as its day and time in the reader's zone", () => {
        const text = cellDisplay(CREATED, row('detail'), AT, PLAIN).text
        expect(text).toBe(dateTimeText(AT))
        expect(text).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 2026, \d{1,2}:\d{2}/)
    })

    it('labels a row typed datetime with the same text', () => {
        const labelled: ResultRow = { ...row('detail'), labelType: 'datetime', labelValue: AT }
        expect(rowLabelText(labelled, PLAIN)).toBe(dateTimeText(AT))
    })

    // The engine sends an instant of the data as milliseconds
    it('shows a date-time of milliseconds as that day and time, in a cell and a label', () => {
        const at = Date.parse('2026-11-14T22:07:00.000Z')
        expect(cellDisplay(CREATED, row('detail'), at, PLAIN).text).toBe(dateTimeText(AT))
        const labelled: ResultRow = { ...row('detail'), labelType: 'datetime', labelValue: at }
        expect(rowLabelText(labelled, PLAIN)).toBe(dateTimeText(AT))
    })

    it('keeps a date cell a day', () => {
        expect(cellDisplay(DAY, row('detail'), '2026-11-14', PLAIN).text).toBe('Nov 14, 2026')
        expect(cellDisplay(DAY, row('detail'), '2026-11-14 00:00:00.000Z', PLAIN).text).toBe(
            'Nov 14, 2026'
        )
    })

    it('exports the zone words a package screen reads', () => {
        expect(timeZoneWords('America/Chicago')).toBe('Central Time')
    })
})

describe('zoneLine (T1, R5)', () => {
    const CHICAGO = 'America/Chicago'
    const USER: ResultColumn = { id: 'user', label: 'User', type: 'text' }
    const DAY: ResultColumn = { id: 'day', label: 'Day', type: 'date' }
    const CREATED: ResultColumn = { id: 'created', label: 'Created', type: 'datetime' }
    const ENTRY: ResultColumn = {
        id: 'entry',
        label: 'Entry',
        type: 'relation',
        labelCell: 'entry@label',
        labelType: 'datetime',
    }

    it('names the zone once when a shown column is a date-time', () => {
        expect(zoneLine([DAY, CREATED], CHICAGO)).toBe('Times in Central Time')
        expect(zoneLine([CREATED, { ...CREATED, id: 'updated' }], CHICAGO)).toBe(
            'Times in Central Time'
        )
    })

    it('is null when no shown column is a date-time', () => {
        expect(zoneLine([DAY, USER], CHICAGO)).toBeNull()
        expect(zoneLine([], CHICAGO)).toBeNull()
    })

    it('counts a link whose record label is a date-time', () => {
        expect(zoneLine([USER, ENTRY], CHICAGO)).toBe('Times in Central Time')
    })

    // The first column cannot be hidden (shownColumns), so the date-time is second.
    it('is null when Customize hid the only date-time column', () => {
        const columns = [USER, CREATED]
        expect(zoneLine(shownColumns(columns, ['created']), CHICAGO)).toBeNull()
        expect(zoneLine(shownColumns(columns, []), CHICAGO)).toBe('Times in Central Time')
    })

    it("names the reader's zone by default", () => {
        expect(zoneLine([CREATED])).toBe(`Times in ${timeZoneWords()}`)
    })
})
