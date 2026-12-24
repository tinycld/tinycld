import {
    countDownload,
    type DownloadCounters,
    downloadLimitReached,
    SHARE_LIMITS,
    startsDownload,
} from '@tinycld/core/server/sharing/downloads'
import { describe, expect, test } from 'vitest'

const noon = Date.UTC(2027, 0, 15, 12)
const today = '2027-01-15'
const NO_LIMITS = { lifetime: 0, perDay: 0 }
const fresh: DownloadCounters = { count: 0, dayCount: 0, day: '' }

test('a visitor has the limits of the old server, and each rule has a name of its own', () => {
    const minute = { windowMs: 60_000 }
    const { link, attachment, code } = SHARE_LIMITS
    expect(link).toMatchObject({
        network: { limit: 120, ...minute },
        visitor: { limit: 60, ...minute },
        link: { limit: 600, ...minute },
    })
    expect(attachment).toMatchObject({
        network: { limit: 1_200, ...minute },
        visitor: { limit: 600, ...minute },
        link: { limit: 6_000, ...minute },
    })
    expect(code).toMatchObject({ limit: 10, ...minute })
    const rules = [...Object.values(link), ...Object.values(attachment), code]
    expect(new Set(rules.map(({ name }) => name)).size).toBe(7)
})

describe('`countDownload`', () => {
    test('counts the first download of a new link', () => {
        expect(countDownload(fresh, NO_LIMITS, noon)).toEqual({ count: 1, dayCount: 1, day: today })
    })

    test('permits as many downloads as the lifetime limit, over all days', () => {
        const limits = { lifetime: 3, perDay: 0 }
        const last = countDownload({ count: 2, dayCount: 2, day: '2027-01-14' }, limits, noon)
        expect(last).toEqual({ count: 3, dayCount: 1, day: today })
        expect(countDownload({ count: 3, dayCount: 1, day: today }, limits, noon)).toBeNull()
        expect(countDownload({ count: 3, dayCount: 3, day: '2020-01-01' }, limits, noon)).toBeNull()
    })

    test('permits as many downloads in one day as the limit of the day', () => {
        const limits = { lifetime: 0, perDay: 2 }
        const second = countDownload({ count: 9, dayCount: 1, day: today }, limits, noon)
        expect(second).toEqual({ count: 10, dayCount: 2, day: today })
        expect(countDownload({ count: 10, dayCount: 2, day: today }, limits, noon)).toBeNull()
    })

    test('starts a new day at 00:00 UTC', () => {
        const limits = { lifetime: 0, perDay: 2 }
        const full = { count: 10, dayCount: 2, day: today }
        const midnight = Date.UTC(2027, 0, 16)
        expect(countDownload(full, limits, midnight - 1)).toBeNull()
        expect(countDownload(full, limits, midnight)).toEqual({
            count: 11,
            dayCount: 1,
            day: '2027-01-16',
        })
    })

    test('a limit of 0 never refuses', () => {
        const many = { count: 1_000_000, dayCount: 1_000_000, day: today }
        expect(countDownload(many, NO_LIMITS, noon)).toEqual({
            count: 1_000_001,
            dayCount: 1_000_001,
            day: today,
        })
    })

    // The clock went back: a new day count for each such step would give the downloads of a day again
    test('a day in the future goes on, and gives no new count', () => {
        const limits = { lifetime: 0, perDay: 2 }
        const tomorrow = { count: 5, dayCount: 1, day: '2027-01-16' }
        const next = { count: 6, dayCount: 2, day: '2027-01-16' }
        expect(countDownload(tomorrow, limits, noon)).toEqual(next)
        expect(countDownload(next, limits, noon)).toBeNull()
    })

    test('does not change its argument', () => {
        const counters = Object.freeze({ count: 1, dayCount: 1, day: today })
        expect(countDownload(counters, NO_LIMITS, noon)).not.toBe(counters)
    })

    const wrongNumbers = [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, '3', null, undefined]

    test.each(wrongNumbers)('throws on the number %s, and permits nothing', wrong => {
        const value = wrong as number
        const limits = { lifetime: 5, perDay: 5 }
        const counters = { count: 1, dayCount: 1, day: today }
        const calls = [
            () => countDownload({ ...counters, count: value }, limits, noon),
            () => countDownload({ ...counters, dayCount: value }, limits, noon),
            () => countDownload(counters, { ...limits, lifetime: value }, noon),
            () => countDownload(counters, { ...limits, perDay: value }, noon),
        ]
        const names = ['count', 'dayCount', 'lifetime', 'perDay']
        calls.forEach((call, index) => {
            expect(call).toThrow(`share downloads: ${names[index]} must be`)
        })
    })

    test.each(['tomorrow', '2027-1-15', '15.01.2027', null])('throws on the day %j', day => {
        const counters = { count: 1, dayCount: 1, day: day as string }
        expect(() => countDownload(counters, NO_LIMITS, noon)).toThrow('share downloads: day must')
    })
})

describe('`startsDownload`', () => {
    const request = (method: string, range?: string) =>
        new Request('http://127.0.0.1/', { method, headers: range ? { Range: range } : {} })

    // The answer is the full file for each of them
    test.each([
        undefined,
        'bytes=0-',
        'bytes=500-',
        'bytes=1-',
        'bytes=-1',
        'nonsense',
    ])('each GET counts, also with the range %s', range => {
        expect(startsDownload(request('GET', range))).toBe(true)
    })

    test('HEAD does not count', () => {
        expect(startsDownload(request('HEAD'))).toBe(false)
    })
})

test('the refusal has the status 429 and the code `download_limit`', async () => {
    const response = downloadLimitReached()
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({
        error: { code: 'download_limit', message: expect.stringMatching(/^This .+\.$/) },
    })
})
