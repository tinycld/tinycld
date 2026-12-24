import { nextReadIn } from '@tinycld/core/client/internal/lib/sharing/next-read'
import { expect, test } from 'vitest'

const MINUTE = 60_000
const now = Date.UTC(2027, 0, 15, 12)
const lastRead = now

test('a link and an address with no end are not read again', () => {
    expect(nextReadIn({ now, lastRead })).toBe(false)
    expect(nextReadIn({ now, lastRead, expiresAt: null })).toBe(false)
})

test('reads a minute before the end of the address, or at the end of the link: the first of the two', () => {
    const fileUrlEndsAt = now + 10 * MINUTE
    expect(nextReadIn({ now, lastRead, fileUrlEndsAt })).toBe(9 * MINUTE)
    expect(nextReadIn({ now, lastRead, fileUrlEndsAt, expiresAt: now + 5 * MINUTE })).toBe(
        5 * MINUTE
    )
    expect(nextReadIn({ now, lastRead, fileUrlEndsAt, expiresAt: now + 60 * MINUTE })).toBe(
        9 * MINUTE
    )
})

test('a time that is over gives no loop: 30 s pass between two reads', () => {
    const over = { expiresAt: now - 60 * MINUTE }
    expect(nextReadIn({ now, lastRead, ...over })).toBe(30_000)
    expect(nextReadIn({ now, lastRead: now - 20_000, ...over })).toBe(10_000)
    // A device that slept. 0 would be no timer
    expect(nextReadIn({ now, lastRead: now - 60 * MINUTE, ...over })).toBe(1)
})

test('an end after a year is a timer that the browser can hold', () => {
    const expiresAt = now + 365 * 24 * 60 * MINUTE
    expect(nextReadIn({ now, lastRead, expiresAt })).toBe(2 ** 31 - 1)
})
