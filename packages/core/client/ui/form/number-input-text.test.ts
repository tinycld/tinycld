import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { parseNumberText } from '@tinycld/core/client/ui/form/number-input-text'
import { describe, expect, it, test } from 'vitest'

const US = numberSigns('en-US')
const DE = numberSigns('de-DE')
const decimal = { allowDecimal: true }

describe('parseNumberText', () => {
    it('reads U+2212 MINUS SIGN as a minus, decimal or integer', () => {
        expect(parseNumberText('−5', {}, US)).toEqual({ text: '-5', value: -5 })
        expect(parseNumberText('−1.25', decimal, US)).toEqual({ text: '-1.25', value: -1.25 })
        expect(parseNumberText('−,5', decimal, DE)).toEqual({ text: '-.5', value: -0.5 })
    })

    it('has no number yet for a part of one', () => {
        for (const text of ['', '-', '.', '-.']) {
            expect(parseNumberText(text, decimal, US)).toEqual({ text, value: null })
        }
        for (const text of ['', '-']) {
            expect(parseNumberText(text, {}, US)).toEqual({ text, value: null })
        }
        expect(parseNumberText('1.', decimal, US)).toEqual({ text: '1.', value: 1 })
    })

    it('keeps every decimal the user typed, for the caller to judge', () => {
        expect(parseNumberText('7.555', decimal, US)).toEqual({ text: '7.555', value: 7.555 })
    })

    it('reads the decimal sign of the region, and the point in each region', () => {
        expect(parseNumberText('1,', decimal, DE)).toEqual({ text: '1.', value: 1 })
        expect(parseNumberText('1,5', decimal, DE)).toEqual({ text: '1.5', value: 1.5 })
        expect(parseNumberText('1.5', decimal, DE)).toEqual({ text: '1.5', value: 1.5 })
    })

    // Without the text, the user would see and save another number
    test.each([
        ['1.2.3', US],
        ['abc', US],
        ['1−2', US],
        ['12 kg', US],
        ['1e5', US],
        ['1,5', US],
        ['1,', US],
        ['1,23,456', US],
        ['1234,567', US],
        ['1.5,', US],
        ['1,5,', DE],
        ['1.23,5', DE],
        ['1.234,5,6', DE],
        ['1,234.5', DE],
    ])('keeps the text %j, which is no clear number', (text, signs) => {
        expect(parseNumberText(text, decimal, signs)).toEqual({ text, value: null })
    })

    test.each([
        ['1,234', US, '1234', 1234],
        ['-1,234,567.25', US, '-1234567.25', -1_234_567.25],
        ['1.234,', DE, '1234.', 1234],
        ['1.234,5', DE, '1234.5', 1234.5],
        ['1.234.567', DE, '1234567', 1_234_567],
        // The keyboard gives a usual space and a usual apostrophe
        ['1 234,5', numberSigns('fr-FR'), '1234.5', 1234.5],
        ["1'234.5", numberSigns('de-CH'), '1234.5', 1234.5],
    ])('reads the clear groups of %j', (raw, signs, text, value) => {
        expect(parseNumberText(raw, decimal, signs)).toEqual({ text, value })
    })

    it('makes no group of a fraction with a second decimal sign', () => {
        for (const text of ['1,234,', '1,234,5']) {
            expect(parseNumberText(text, decimal, DE)).toEqual({ text, value: null })
        }
    })

    it('takes only a whole number without decimals', () => {
        expect(parseNumberText('7', {}, US)).toEqual({ text: '7', value: 7 })
        expect(parseNumberText('1.234', {}, DE)).toEqual({ text: '1234', value: 1234 })
        for (const text of ['1.5', '1.', '1.234']) {
            expect(parseNumberText(text, {}, US)).toEqual({ text, value: null })
        }
        for (const text of ['1,', '1,5', '1.234,5']) {
            expect(parseNumberText(text, {}, DE)).toEqual({ text, value: null })
        }
    })

    it('has no number for more digits than a number of JavaScript holds', () => {
        const largest = '999999999999999'
        expect(parseNumberText(largest, {}, US).value).toBe(999_999_999_999_999)
        expect(parseNumberText(`${largest}9`, {}, US)).toEqual({ text: `${largest}9`, value: null })
        expect(parseNumberText('0.1234567890123456', decimal, US).value).toBeNull()
        expect(parseNumberText('0.0000000000000000001', decimal, US).value).toBe(1e-19)
    })

    it('leaves the limits to the schema', () => {
        expect(parseNumberText('-1', { min: 0 }, US)).toEqual({ text: '-1', value: -1 })
    })

    it('drops the space around a pasted number', () => {
        expect(parseNumberText(' 12.5\n', decimal, US)).toEqual({ text: '12.5', value: 12.5 })
    })
})

test('numberSigns gives the signs of the region', () => {
    expect(US).toEqual({ group: ',', decimal: '.' })
    expect(DE).toEqual({ group: '.', decimal: ',' })
    expect(numberSigns('ar-EG')).toEqual({ group: '٬', decimal: '٫' })
})
