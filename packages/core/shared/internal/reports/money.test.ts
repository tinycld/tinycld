import { roundHalfAwayToWhole } from '@tinycld/core/shared/internal/lib/forms/expression'
import { describe, expect, it } from 'vitest'
import { centsFromText, formatMoney, MAX_STORED_AMOUNT, textFromCents } from './money'

describe('amount text', () => {
    it('reads and writes whole cents exactly', () => {
        expect(centsFromText('1234.5')).toBe(123450)
        expect(centsFromText('-0.07')).toBe(-7)
        expect(centsFromText('12.345')).toBeNull()
        expect(textFromCents(-7)).toBe('-0.07')
    })
})

describe('formatMoney', () => {
    it('formats whole cents with the currency layout', () => {
        expect(formatMoney(123456, 'USD')).toBe('$1,234.56')
        expect(formatMoney(-5, 'USD')).toBe('-$0.05')
        expect(formatMoney(123456, 'EUR')).toBe('€1,234.56')
    })

    it('is exact at 2^53-1', () => {
        expect(MAX_STORED_AMOUNT).toBe(9007199254740991)
        expect(formatMoney(9007199254740991, 'USD')).toBe('$90,071,992,547,409.91')
    })

    it('never shows a negative zero', () => {
        expect(formatMoney(-0.4, 'USD')).toBe('$0.00')
    })

    it('falls back to plain digits for no or an unknown currency', () => {
        expect(formatMoney(123456, '')).toBe('1,234.56')
        expect(formatMoney(123456, 'NOT A CODE')).toBe('1,234.56 NOT A CODE')
    })

    it('shows a dash for a value that is not a number', () => {
        expect(formatMoney(Number.NaN, 'USD')).toBe('—')
    })
})

describe('roundHalfAwayToWhole', () => {
    it('rounds halves away from zero', () => {
        expect(roundHalfAwayToWhole(2.5)).toBe(3)
        expect(roundHalfAwayToWhole(-2.5)).toBe(-3)
        // 10.005 * 100 is 1000.4999999999999 in float64; a person reading 10.005 expects 1001.
        expect(roundHalfAwayToWhole(10.005 * 100)).toBe(1001)
    })

    it('rounds 1.005 at 2 decimals to 1.01, as the export (forms.RoundHalfAwayToWhole) does', () => {
        expect((roundHalfAwayToWhole(1.005 * 100) / 100).toFixed(2)).toBe('1.01')
        expect((roundHalfAwayToWhole(-1.005 * 100) / 100).toFixed(2)).toBe('-1.01')
    })

    // The old money.ts nudge, Math.round(|v| * (1 + EPSILON)), rounds up a value
    // 2 ulp under a half too: 5 * 1.001 * 100 is 500.4999999999999.
    it('rounds a value 2 ulp under a half up, as the old money.ts nudge did', () => {
        expect(5 * 1.001 * 100).toBe(500.4999999999999)
        expect(roundHalfAwayToWhole(500.4999999999999)).toBe(501)
        expect(roundHalfAwayToWhole(-500.4999999999999)).toBe(-501)
    })

    // Near 2^52 the nudge |v| * EPSILON is about one step: a half there
    // rounds one step away from zero, never two, as the recorded files have it.
    it('rounds a half near 2^52 one step away from zero', () => {
        expect(roundHalfAwayToWhole(4503599627370494.5)).toBe(4503599627370495)
        expect(roundHalfAwayToWhole(-4503599627370494.5)).toBe(-4503599627370495)
    })

    // Whole cents are exact up to 2^53-1, so the nudge must not move one.
    it('keeps a whole number near 2^52 as it is', () => {
        expect(roundHalfAwayToWhole(4503599627370495)).toBe(4503599627370495)
        expect(roundHalfAwayToWhole(-4503599627370495)).toBe(-4503599627370495)
    })
})
