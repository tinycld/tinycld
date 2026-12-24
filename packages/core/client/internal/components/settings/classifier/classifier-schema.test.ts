import { classifierSchemaFor } from '@tinycld/core/client/internal/components/settings/classifier/classifier-schema'
import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { expect, test } from 'vitest'

const VALUES = { budgetUsd: '5', fullThreshold: '0.7', autoActionThreshold: '0.9' }
const US = numberSigns('en-US')
const DE = numberSigns('de-DE')

function check(patch: Partial<typeof VALUES>, signs = US) {
    const { data, error } = classifierSchemaFor(signs).safeParse({ ...VALUES, ...patch })
    return data ?? error?.issues.map(({ message }) => message)
}
const budget = (budgetUsd: string, signs = US) => {
    const result = check({ budgetUsd }, signs)
    return Array.isArray(result) ? result : result?.budgetUsd
}

const NO_NUMBER = ['Enter a number']
const DECIMALS = ['Use at most two decimals']

test('a comma is the decimal sign only in a region that has it', () => {
    const values = { budgetUsd: ' 12,5 ', fullThreshold: '0,8', autoActionThreshold: '0,95' }
    expect(check(values, DE)).toEqual({
        budgetUsd: '12.5',
        fullThreshold: '0.8',
        autoActionThreshold: '0.95',
    })
    expect(check(values, US)).toEqual([...NO_NUMBER, ...NO_NUMBER, ...NO_NUMBER])
})

test('a budget with a separator of thousands is what the region means, and never a small one', () => {
    expect(budget('1,000')).toBe('1000')
    expect(budget('1,234.50')).toBe('1234.50')
    expect(budget('1,234,567')).toBe('1234567')
    expect(budget('1.234,50', DE)).toBe('1234.50')
    // A thousand or a fraction: a point is a decimal sign in each region
    for (const signs of [US, DE]) expect(budget('1.000', signs)).toEqual(DECIMALS)
    expect(budget('1,000', DE)).toEqual(DECIMALS)
    for (const text of ['1,00', '0,000', '1,23,456', '1e3', 'five', '-']) {
        expect(budget(text), text).toEqual(NO_NUMBER)
    }
})

test('a budget is a number with at most two decimals, and not negative', () => {
    expect(budget('1000')).toBe('1000')
    expect(budget('.5')).toBe('.5')
    expect(budget('0.29')).toBe('0.29')
    expect(budget('1.234')).toEqual(DECIMALS)
    expect(budget('-5')).toEqual(['The budget cannot be negative'])
    expect(budget('  ')).toEqual(['Enter a value'])
})

test('a share outside its limits is refused', () => {
    expect(check({ fullThreshold: '1.1' })).toEqual(['Use a value from 0 to 1'])
    expect(check({ autoActionThreshold: '0,4' }, DE)).toEqual(['Use a value from 0.5 to 1'])
})
