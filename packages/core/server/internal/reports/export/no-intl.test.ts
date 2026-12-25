// The server has no Intl: the text of a cell is the same without it.
import fixture from '@tinycld/core/shared/internal/reports/fixtures/format-cases.json'
import type {
    CellValue,
    ResultColumn,
    ResultRow,
} from '@tinycld/core/shared/internal/reports/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const intl = Intl
let format: typeof import('@tinycld/core/shared/internal/reports/format')
let money: typeof import('@tinycld/core/shared/internal/reports/money')
let zones: typeof import('@tinycld/core/shared/internal/reports/date-time')

beforeAll(async () => {
    vi.resetModules()
    vi.stubGlobal('Intl', undefined)
    format = await import('@tinycld/core/shared/internal/reports/format')
    money = await import('@tinycld/core/shared/internal/reports/money')
    zones = await import('@tinycld/core/shared/internal/reports/date-time')
})

afterAll(() => vi.unstubAllGlobals())

describe('without Intl', () => {
    it('writes each currency as en-US Intl writes it', () => {
        for (const currency of intl.supportedValuesOf('currency')) {
            const real = new intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            })
            for (const cents of [0, 5, -123456]) {
                expect(money.formatMoney(cents, currency), currency).toBe(real.format(cents / 100))
            }
            expect(money.formatMoney(5, currency.toLowerCase())).toBe(real.format(0.05))
        }
    })

    it('writes a fraction of a cent, a plain amount and a code that is none', () => {
        expect(money.formatMoney(-123456.4, '')).toBe('-1,234.56')
        expect(money.formatMoney(100.5, 'USD')).toBe('$1.01')
        expect(money.formatMoney(500, 'ZOOX')).toBe('5.00 ZOOX')
        expect(money.formatMoney(500, 'qqq')).toBe('QQQ\u00a05.00')
    })

    // The cells of the fixtures that both sides read: a date-time takes the zone of the request
    it.each(
        fixture.cells.filter(c => c.column.type !== 'datetime').map(c => [c.name, c] as const)
    )('cell: %s', (_name, c) => {
        const { hidden: _hidden, ...display } = c.display
        const value = 'nonFinite' in c ? Number(c.nonFinite) : c.value
        const shown = format.cellDisplay(
            c.column as ResultColumn,
            c.row as unknown as ResultRow,
            value as CellValue,
            display as import('@tinycld/core/shared/internal/reports/format').NumberFormat
        )
        expect(shown.text).toBe(c.text)
    })

    it('writes a date-time with the offsets of the request', () => {
        const zone = { name: 'x', changes: [[0, 330]] as [number, number][] }
        expect(zones.formatDateTimeAt('2026-11-14 22:07:00.000Z', zone, true)).toBe(
            'Nov 15, 2026, 3:37 AM'
        )
        expect(zones.formatDateTimeAt('2026-11-14 22:07:00.000Z', zone, false)).toBe(
            'Nov 15, 2026, 03:37'
        )
        expect(zones.formatDateTimeAt('2026-11-14', zone, false)).toBe('Nov 14, 2026')
        expect(zones.formatDateTimeAt('soon', zone, false)).toBe('soon')
    })
})
