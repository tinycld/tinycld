import { isShorterAuditTime, storedAuditTime } from '@tinycld/core/shared/internal/lib/audit-time'
import { describe, expect, test } from 'vitest'

describe('the stored time of the audit log', () => {
    test('with no row it is 90 days', () => {
        expect(storedAuditTime(undefined)).toBe(90)
    })

    test('is one of the choices', () => {
        for (const value of [90, 365, 1095, 'never']) {
            expect(storedAuditTime({ value })).toBe(value)
        }
    })

    // Null and not the default: the job would delete what the owner wanted to keep
    test('is null for each other value of a row', () => {
        for (const value of [null, undefined, 0, 30, '90', 'Never', [90], { days: 90 }]) {
            expect(storedAuditTime({ value }), JSON.stringify(value)).toBeNull()
        }
    })
})

describe('a shorter time', () => {
    test('deletes entries that the current time keeps', () => {
        expect(isShorterAuditTime(90, 365)).toBe(true)
        expect(isShorterAuditTime(1095, 'never')).toBe(true)
        expect(isShorterAuditTime(365, 90)).toBe(false)
        expect(isShorterAuditTime('never', 1095)).toBe(false)
        expect(isShorterAuditTime(90, 90)).toBe(false)
    })

    // Nothing is deleted while the stored time is not valid
    test('is each time with an end, after a value that is not valid', () => {
        expect(isShorterAuditTime(1095, null)).toBe(true)
        expect(isShorterAuditTime('never', null)).toBe(false)
    })
})
