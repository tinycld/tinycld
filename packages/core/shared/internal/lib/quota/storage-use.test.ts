import {
    isOverLimit,
    storageText,
    sumBytes,
    usersOfPages,
} from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { expect, test } from 'vitest'

test('sumBytes adds the counters, and gives 0 for none', () => {
    expect(sumBytes([{ bytes: 3 }, { bytes: 4 }])).toBe(7)
    expect(sumBytes([])).toBe(0)
})

const user = (id: string, bytes: number) => ({ id, bytes })

test('usersOfPages puts the pages in one list', () => {
    const pages = [{ users: [user('a', 3), user('b', 2)] }, { users: [user('c', 1)] }]
    expect(usersOfPages(pages)).toEqual([user('a', 3), user('b', 2), user('c', 1)])
    expect(usersOfPages([])).toEqual([])
})

// The use of the user became less after the first page was read
test('usersOfPages has a user of two pages one time, at the newer place', () => {
    const pages = [{ users: [user('a', 9), user('b', 8)] }, { users: [user('c', 7), user('a', 1)] }]
    expect(usersOfPages(pages)).toEqual([user('b', 8), user('c', 7), user('a', 1)])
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
