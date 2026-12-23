import { type NumberSigns, numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { parseNumberText, plainNumber } from '@tinycld/core/client/ui/form/number-input-text'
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

describe('the number is the one that the text means in the region, or none', () => {
    const PARTS = ['0', '1', '12', '123', '001', '012', '500', '1234']

    /** Each text of one to three parts with the two signs between them, with a minus and with a sign at the end. */
    function textsOf({ decimal, group }: NumberSigns): string[] {
        const signs = [decimal, group, '.']
        const joined = [...PARTS]
        for (const first of PARTS) {
            for (const second of PARTS) {
                for (const sign of signs) {
                    joined.push(`${first}${sign}${second}`)
                    for (const third of PARTS) {
                        for (const last of signs) {
                            joined.push(`${first}${sign}${second}${last}${third}`)
                        }
                    }
                }
            }
        }
        const all = joined.flatMap(text => [text, `${text}${decimal}`, `${decimal}${text}`])
        return [...new Set(all.flatMap(text => [text, `-${text}`]))]
    }

    /**
     * The ways to write `value` with the number of decimals of `text`: with no groups and a point or the sign of the
     * region, and as the region groups it. India also reads groups of three, so its signs go with the groups of `en-US`.
     */
    function writingsOf(value: number, text: string, locale: string, signs: NumberSigns) {
        const isNegative = text.startsWith('-')
        const digits = text.replace(/\D+$/, '')
        const waysFor = (sign: string) => {
            const at = digits.lastIndexOf(sign)
            const decimals = at < 0 ? 0 : digits.length - at - 1
            const plain = Math.abs(value).toFixed(decimals)
            const grouped = new Intl.NumberFormat(locale === 'en-IN' ? 'en-US' : locale, {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            }).format(Math.abs(value))
            return [plain, plain.replace('.', signs.decimal), grouped]
        }
        const ways = [...waysFor(signs.decimal), ...waysFor('.'), ...waysFor('no sign')]
        return ways.map(way => (isNegative ? `-${way}` : way))
    }

    // A plain number can have zeros at the start, and nothing before the decimal sign. A group cannot.
    const withoutZeros = (text: string, { decimal }: NumberSigns) => {
        const bare = text.endsWith(decimal) || text.endsWith('.') ? text.slice(0, -1) : text
        const [, minus, rest] = /^(-?)(.*)$/.exec(bare) ?? []
        const signs = Array.from(rest).filter(sign => !/\d/.test(sign))
        if (signs.length > 1 || (signs.length === 1 && ![decimal, '.'].includes(signs[0]))) {
            return bare
        }
        return minus + rest.replace(/^0+(?=\d)/, '').replace(/^(?=\D)/, '0')
    }

    test.each([
        ['en-US', true],
        ['en-US', false],
        ['de-DE', true],
        ['de-DE', false],
        ['fr-CH', true],
        ['fr-CH', false],
        ['en-IN', true],
        ['en-IN', false],
    ])('%s, with decimals: %s', (locale, allowDecimal) => {
        const signs = numberSigns(locale)
        const wrong: string[] = []
        let numbers = 0
        for (const text of textsOf(signs)) {
            const { value } = parseNumberText(text, { allowDecimal }, signs)
            if (value === null) continue
            numbers += 1
            const isWhole = allowDecimal || Number.isInteger(value)
            const meant = withoutZeros(text, signs)
            if (!isWhole || !writingsOf(value, meant, locale, signs).includes(meant)) {
                wrong.push(`${text} gave ${value}`)
            }
        }
        expect(wrong).toEqual([])
        expect(numbers).toBeGreaterThan(20)
    })

    test.each([
        ['0,123', US, false],
        ['0.123', DE, false],
        ['-0.500', DE, false],
        ['0.123,5', DE, true],
        ['012,345', US, true],
    ])('%j has a zero before its first group sign, and is no number', (text, signs, allowDecimal) => {
        expect(parseNumberText(text, { allowDecimal }, signs)).toEqual({ text, value: null })
    })

    test('a number that the region writes comes back', () => {
        for (const locale of ['en-US', 'de-DE', 'fr-CH']) {
            for (const value of [0, 7, 999, 1000, 12_345, 1_234_567, -1_234_567]) {
                const text = new Intl.NumberFormat(locale).format(value)
                expect(parseNumberText(text, {}, numberSigns(locale)).value).toBe(value)
            }
            const text = new Intl.NumberFormat(locale).format(1_234_567.25)
            expect(parseNumberText(text, decimal, numberSigns(locale)).value).toBe(1_234_567.25)
        }
        expect(parseNumberText('12,34,567.5', decimal, numberSigns('en-IN')).value).toBeNull()
    })
})

// The region of the device has no part in it: with a decimal comma, "1.234" could be 1234
test('plainNumber reads the text of a caller with the point only', () => {
    expect(plainNumber('1.234', decimal)).toBe(1.234)
    expect(plainNumber('1.234', {})).toBeNull()
    expect(plainNumber('1234', {})).toBe(1234)
    for (const text of ['', '-', '1,5', '1.234,5']) expect(plainNumber(text, decimal)).toBeNull()
})

test('numberSigns gives the signs of the region', () => {
    expect(US).toEqual({ group: ',', decimal: '.' })
    expect(DE).toEqual({ group: '.', decimal: ',' })
    expect(numberSigns('ar-EG')).toEqual({ group: '٬', decimal: '٫' })
})
