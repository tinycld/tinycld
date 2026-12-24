import {
    bytesToGb,
    gbToBytes,
    limitToValues,
    storageLimitSchema,
    valuesToLimit,
} from '@tinycld/core/shared/internal/lib/quota/storage-form'
import { isStorageLimit } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { describe, expect, test } from 'vitest'

const GB = 2 ** 30

test('gbToBytes gives a whole number of bytes', () => {
    expect(gbToBytes(1.5)).toBe(1_610_612_736)
    expect(Number.isInteger(gbToBytes(5.03))).toBe(true)
})

describe('bytesToGb', () => {
    test('has two decimals', () => {
        expect(bytesToGb(5 * GB)).toBe(5)
        expect(bytesToGb(5_400_000_000)).toBe(5.03)
    })

    // 0 in the field would say that there is no limit
    test('never shows a small limit as 0', () => {
        expect(bytesToGb(1)).toBe(0.01)
    })
})

describe('the values of the form', () => {
    test('no limit is an empty field, in the two directions', () => {
        expect(limitToValues(0)).toEqual({ value: '' })
        expect(valuesToLimit({ value: '' })).toBe(0)
        expect(valuesToLimit({ value: 0 })).toBe(0)
    })

    test('a limit is a number of GB, in the two directions', () => {
        expect(limitToValues(5 * GB)).toEqual({ value: 5 })
        expect(valuesToLimit({ value: 5 })).toBe(5 * GB)
    })
})

describe('storageLimitSchema', () => {
    const messageOf = (value: unknown) =>
        storageLimitSchema.safeParse({ value }).error?.issues[0]?.message

    test.each(['', 0, 0.01, 1.1, 5.03, 8_388_607.99])('takes %j', value => {
        expect(messageOf(value)).toBeUndefined()
        const parsed = storageLimitSchema.parse({ value })
        expect(isStorageLimit(valuesToLimit(parsed))).toBe(true)
    })

    test('0 is an empty field', () => {
        expect(storageLimitSchema.parse({ value: 0 })).toEqual({ value: '' })
    })

    test.each([
        [-1, 'Enter 0 or more'],
        [(2 ** 53 - 1) / GB + 1, 'Enter less than 8,388,608'],
        [8_388_608, 'Enter less than 8,388,608'],
        [0.001, 'Use at most 2 decimals'],
        // What the field holds during the typing
        ['-', 'Enter a number, or leave the field empty'],
        ['.', 'Enter a number, or leave the field empty'],
    ])('refuses %j', (value, message) => {
        expect(messageOf(value)).toBe(message)
    })
})
