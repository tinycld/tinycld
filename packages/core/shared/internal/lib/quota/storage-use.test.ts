import {
    isOverLimit,
    storageText,
    sumBytes,
    usersByUse,
} from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { expect, test } from 'vitest'

test('sumBytes adds the counters, and gives 0 for none', () => {
    expect(sumBytes([{ bytes: 3 }, { bytes: 4 }])).toBe(7)
    expect(sumBytes([])).toBe(0)
})

test('usersByUse adds the packages of a user, and has the largest use first', () => {
    const rows = usersByUse([
        { email: 'one@widgets.test', usage: [{ bytes: 5 }] },
        { email: 'two@widgets.test', usage: [{ bytes: 4 }, { bytes: 3 }] },
        { email: 'none@widgets.test', usage: [] },
    ])
    expect(rows.map(({ email, bytes }) => [email, bytes])).toEqual([
        ['two@widgets.test', 7],
        ['one@widgets.test', 5],
        ['none@widgets.test', 0],
    ])
})

test('usersByUse has the order of the emails for an equal use, also with a user who has none', () => {
    const emails = ['c@widgets.test', null, 'a@widgets.test', 'b@widgets.test']
    const rows = usersByUse(emails.map(email => ({ email, usage: [] })))
    expect(rows.map(({ email }) => email)).toEqual([
        null,
        'a@widgets.test',
        'b@widgets.test',
        'c@widgets.test',
    ])
})

test('isOverLimit is false at the limit, and with no limit', () => {
    expect(isOverLimit(11, 10)).toBe(true)
    expect(isOverLimit(10, 10)).toBe(false)
    expect(isOverLimit(11, 0)).toBe(false)
})

test('storageText shows 0 as a number and not as a dash', () => {
    expect(storageText(0)).toBe('0 B')
    expect(storageText(2 ** 30)).toBe('1.0 GB')
})
