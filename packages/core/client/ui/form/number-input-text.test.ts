import { decimalSign } from '@tinycld/core/client/ui/form/decimal-sign'
import {
    isTextOfValue,
    type NumberTextRules,
    parseNumberText,
} from '@tinycld/core/client/ui/form/number-input-text'
import { describe, expect, it } from 'vitest'

const decimal = { allowDecimal: true }

describe('parseNumberText', () => {
    const parse = (raw: string, rules: NumberTextRules) => parseNumberText(raw, rules, '.')

    it('reads U+2212 MINUS SIGN as a minus, decimal or integer', () => {
        expect(parse('−5', {})).toEqual({ text: '-5', value: -5 })
        expect(parse('−1.25', decimal)).toEqual({ text: '-1.25', value: -1.25 })
        expect(parse('−', decimal)).toEqual({ text: '-', value: null })
    })

    it('keeps partial decimal text with no value yet', () => {
        expect(parse('', decimal)).toEqual({ text: '', value: null })
        expect(parse('-', decimal)).toEqual({ text: '-', value: null })
        expect(parse('.', decimal)).toEqual({ text: '.', value: null })
        expect(parse('1.', decimal)).toEqual({ text: '1.', value: 1 })
    })

    it('keeps every decimal the user typed, for the caller to judge', () => {
        expect(parse('7.555', decimal)).toEqual({ text: '7.555', value: 7.555 })
    })

    it('refuses text that is not a number', () => {
        expect(parse('1.2.3', decimal)).toBeNull()
        expect(parse('abc', decimal)).toBeNull()
        expect(parse('1.5', {})).toBeNull()
        expect(parse('1−2', decimal)).toBeNull()
    })

    it('refuses a value outside min and max', () => {
        expect(parse('11', { min: 0, max: 10 })).toBeNull()
        expect(parse('-1', { min: 0, max: 10 })).toBeNull()
        expect(parse('−1', { ...decimal, min: 0 })).toBeNull()
        expect(parse('7', { min: 0, max: 10 })).toEqual({ text: '7', value: 7 })
    })

    it('keeps an empty or a lone minus integer text with no value', () => {
        expect(parse('', {})).toEqual({ text: '', value: null })
        expect(parse('−', {})).toEqual({ text: '-', value: null })
    })
})

describe('parseNumberText with the decimal sign of the device', () => {
    it('reads a decimal comma as the point, also while the number is not complete', () => {
        expect(parseNumberText('1,', decimal, ',')).toEqual({ text: '1.', value: 1 })
        expect(parseNumberText('1,5', decimal, ',')).toEqual({ text: '1.5', value: 1.5 })
        expect(parseNumberText('−,5', decimal, ',')).toEqual({ text: '-.5', value: -0.5 })
    })

    it('reads the point in each region', () => {
        expect(parseNumberText('1.5', decimal, ',')).toEqual({ text: '1.5', value: 1.5 })
    })

    it('refuses a second decimal sign, of the two kinds', () => {
        expect(parseNumberText('1,5,', decimal, ',')).toBeNull()
        expect(parseNumberText('1.5,', decimal, ',')).toBeNull()
    })

    it('refuses a comma where the point is the decimal sign: there it divides thousands', () => {
        expect(parseNumberText('1,', decimal, '.')).toBeNull()
        expect(parseNumberText('1,500', decimal, '.')).toBeNull()
    })

    it('refuses a decimal comma in a whole number', () => {
        expect(parseNumberText('1,', {}, ',')).toBeNull()
    })
})

describe('decimalSign', () => {
    it('is the sign of the region', () => {
        expect(decimalSign('en-US')).toBe('.')
        expect(decimalSign('de-DE')).toBe(',')
        expect(decimalSign('ar-EG')).toBe('٫')
    })
})

describe('isTextOfValue', () => {
    it('is true for each text of the number', () => {
        expect(isTextOfValue('1.', 1)).toBe(true)
        expect(isTextOfValue('0.50', 0.5)).toBe(true)
        expect(isTextOfValue('0', 0)).toBe(true)
        expect(isTextOfValue('1', 2)).toBe(false)
    })

    it('is false for an empty text and 0: the 0 came from outside', () => {
        expect(isTextOfValue('', 0)).toBe(false)
    })

    it('compares the text itself while the field holds no number', () => {
        expect(isTextOfValue('', '')).toBe(true)
        expect(isTextOfValue('-', '-')).toBe(true)
        expect(isTextOfValue('0', '')).toBe(false)
        expect(isTextOfValue('', undefined)).toBe(false)
    })
})
