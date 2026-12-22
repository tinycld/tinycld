import { chooseSeedAnchor, requestedSeedAnchor, seedAnchorOf } from '@tinycld/core/lib/seed-anchor'
import { describe, expect, test } from 'vitest'

test('a seed that runs with no stored anchor gets an error, not today', async () => {
    const db = { find: async () => [] }
    await expect(seedAnchorOf({ db })).rejects.toThrow(/seed\.anchor.*peerVersions/)
})

describe('chooseSeedAnchor', () => {
    const today = '2026-12-09'

    test('a new database gets today', () => {
        expect(chooseSeedAnchor({ stored: undefined, requested: null, today })).toEqual({
            anchor: today,
            isRequestIgnored: false,
        })
    })

    test('a new database gets the requested anchor', () => {
        expect(chooseSeedAnchor({ stored: undefined, requested: '2027-03-01', today })).toEqual({
            anchor: '2027-03-01',
            isRequestIgnored: false,
        })
    })

    test('the stored row wins over a requested anchor', () => {
        expect(chooseSeedAnchor({ stored: '2026-12-01', requested: '2027-03-01', today })).toEqual({
            anchor: '2026-12-01',
            isRequestIgnored: true,
        })
    })

    test('the stored row wins over today, and a request of the same day is not ignored', () => {
        for (const requested of [null, '2026-12-01']) {
            expect(chooseSeedAnchor({ stored: '2026-12-01', requested, today })).toEqual({
                anchor: '2026-12-01',
                isRequestIgnored: false,
            })
        }
    })

    test.each(['yesterday', '2026-02-30', null, 5])('a stored row with %j is an error', stored => {
        expect(() => chooseSeedAnchor({ stored, requested: null, today })).toThrow(/seed\.anchor/)
    })
})

describe('requestedSeedAnchor', () => {
    test('no value and an empty value ask for nothing', () => {
        expect(requestedSeedAnchor(undefined)).toBeNull()
        expect(requestedSeedAnchor('')).toBeNull()
    })

    test('gives the day', () => {
        expect(requestedSeedAnchor('2027-03-01')).toBe('2027-03-01')
    })

    test.each(['2027-02-30', '03/01/2027'])('%s is refused', value => {
        expect(() => requestedSeedAnchor(value)).toThrow(/YYYY-MM-DD/)
    })
})
