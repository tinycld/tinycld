import { classifierSchema } from '@tinycld/core/client/internal/components/settings/classifier/classifier-schema'
import { expect, test } from 'vitest'

const VALUES = { budgetUsd: '5', fullThreshold: '0.7', autoActionThreshold: '0.9' }

function check(patch: Partial<typeof VALUES>) {
    const { data, error } = classifierSchema.safeParse({ ...VALUES, ...patch })
    return data ?? error?.issues.map(({ message }) => message)
}

test('a comma is the decimal point', () => {
    const values = { budgetUsd: ' 12,5 ', fullThreshold: '0,8', autoActionThreshold: '0,95' }
    expect(check(values)).toEqual({
        budgetUsd: '12.5',
        fullThreshold: '0.8',
        autoActionThreshold: '0.95',
    })
})

test('a budget with a separator of thousands does not become a small one', () => {
    const decimals = 'Use at most two decimals, and no separator for thousands'
    expect(check({ budgetUsd: '1,234' })).toEqual([decimals])
    expect(check({ budgetUsd: '1.234' })).toEqual([decimals])
    // As a number, each of these has no decimals
    for (const budgetUsd of ['1,000', '5,000', '10,000', '1.000', '1,230', '0,000']) {
        expect(check({ budgetUsd }), budgetUsd).toEqual([decimals])
    }
    expect(check({ budgetUsd: '12,50' })).toMatchObject({ budgetUsd: '12.50' })
    expect(check({ budgetUsd: '1000' })).toMatchObject({ budgetUsd: '1000' })
    expect(check({ budgetUsd: ',5' })).toMatchObject({ budgetUsd: '.5' })
    expect(check({ budgetUsd: '-5' })).toEqual(['The budget cannot be negative'])
    expect(check({ budgetUsd: '1e3' })).toEqual([decimals])
    expect(check({ budgetUsd: '1,234.50' })).toEqual(['Enter a number'])
    expect(check({ budgetUsd: '1,234,567' })).toEqual(['Enter a number'])
    expect(check({ budgetUsd: '1234,56' })).toMatchObject({ budgetUsd: '1234.56' })
    expect(check({ budgetUsd: '0.29' })).toMatchObject({ budgetUsd: '0.29' })
})

test('a share outside its limits is refused', () => {
    expect(check({ fullThreshold: '1,1' })).toEqual(['Use a value from 0 to 1'])
    expect(check({ autoActionThreshold: '0,4' })).toEqual(['Use a value from 0.5 to 1'])
})
