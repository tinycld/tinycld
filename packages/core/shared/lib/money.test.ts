// The values of each function are in the test of the internal module. This file holds the public path to its names
// and to the text of a report cell.
import * as money from '@tinycld/core/shared/lib/money'
import { describe, expect, it } from 'vitest'
import { cellDisplay, DEFAULT_DISPLAY } from '../internal/reports/format'

function reportCellText(cents: number, currency: string): string {
    // Only a row such as a total writes the currency beside the amount
    return cellDisplay(
        { id: 'cost', label: 'Cost', type: 'money', currencyCell: 'code' },
        { id: 'total:1', kind: 'total', depth: 0, label: 'Total', cells: { code: currency } },
        cents,
        DEFAULT_DISPLAY
    ).text
}

describe('the public money format', () => {
    it('has these four names and no more', () => {
        expect(Object.keys(money).sort()).toEqual([
            'MAX_STORED_AMOUNT',
            'centsFromText',
            'formatMoney',
            'textFromCents',
        ])
    })

    it.each([
        [123456, 'USD'],
        [123456, 'EUR'],
        [123456, ''],
        [money.MAX_STORED_AMOUNT, 'USD'],
        [-123456, 'USD'],
        [-money.MAX_STORED_AMOUNT, 'EUR'],
        [123456, 'NOT A CODE'],
        [-5, 'NOT A CODE'],
    ])('writes %d %j as a report cell does', (cents, currency) => {
        expect(money.formatMoney(cents, currency)).toBe(reportCellText(cents, currency))
    })
})
