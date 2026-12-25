import { formatNumber } from '@tinycld/core/shared/internal/reports/format'
import { plainNumber } from '@tinycld/core/shared/internal/reports/money'
import { describe, expect, it } from 'vitest'
import { rawCell } from './format'
import { CHICAGO } from './testing/sheets'

const one = (
    type: Parameters<typeof rawCell>[0]['type'],
    value: number | string | boolean | null,
    cells = {}
) =>
    rawCell(
        { id: 'c', label: 'C', type, currency: 'USD' },
        { id: 'r', kind: 'detail', depth: 0, label: '', cells },
        value,
        CHICAGO
    )

describe('rawCell', () => {
    it.each([
        ['money', -123450, 'money', '-1234.50'],
        ['money', -0.4, 'money', '0.00'],
        ['money', 2.5, 'money', '0.03'],
        ['money', 2 ** 60, 'text', 'Too large'],
        ['number', 1e-7, 'number', '0.0000001'],
        ['number', -1.5e22, 'number', '-15000000000000000000000'],
        ['number', Number.NaN, 'text', ''],
        ['percent', 12.5, 'percent', '12.5'],
        ['bool', false, 'bool', 'FALSE'],
        ['date', '2026-03-04 00:00:00.000Z', 'date', '2026-03-04'],
        ['date', 'soon', 'text', 'soon'],
        ['datetime', '2026-03-08 07:59:00.000Z', 'datetime', '2026-03-08 01:59'],
        ['datetime', '2026-03-08 08:00:00.000Z', 'datetime', '2026-03-08 03:00'],
        ['datetime', '2026-03-04', 'date', '2026-03-04'],
        ['month', '2026-03', 'text', 'Mar 2026'],
        ['text', null, 'text', ''],
    ] as const)('%s %s', (type, value, kind, text) => {
        expect(one(type, value)).toEqual({ kind, text })
    })

    it('writes the blank text, the label of a link and (none)', () => {
        expect(one('money', null, { 'c@blank': '-' })).toEqual({ kind: 'text', text: '-' })
        const link = {
            id: 'c',
            label: 'C',
            type: 'relation' as const,
            labelCell: 'c@label',
            labelType: 'money' as const,
        }
        const row = {
            id: 'r',
            kind: 'detail' as const,
            depth: 0,
            label: '',
            cells: { 'c@label': 500 },
        }
        expect(rawCell(link, row, 'id1', CHICAGO)).toEqual({ kind: 'money', text: '5.00' })
        expect(rawCell(link, { ...row, cells: {} }, 'id1', CHICAGO)).toEqual({
            kind: 'text',
            text: '(none)',
        })
        expect(rawCell(link, { ...row, kind: 'group', cells: {} }, null, CHICAGO)).toEqual({
            kind: 'text',
            text: '',
        })
    })

    it('never writes an exponent', () => {
        expect([plainNumber(-0), plainNumber(1.25e-9), plainNumber(1e21)]).toEqual([
            '0',
            '0.00000000125',
            '1000000000000000000000',
        ])
    })
})

describe('formatNumber without Intl', () => {
    it('writes a number as toLocaleString of en-US does', () => {
        const values = [
            0.5,
            -0.5,
            1.0078125,
            1.0000005,
            1234567.0000005,
            -1e-9,
            999.9999999,
            1e21,
            2 ** 53,
        ]
        for (let i = 1; i < 400; i++) values.push(Math.sin(i) * 10 ** (i % 12))
        for (const value of values) {
            if (Number.isSafeInteger(value)) continue
            expect(formatNumber(value), String(value)).toBe(
                value.toLocaleString('en-US', { maximumFractionDigits: 6 })
            )
        }
    })
})
