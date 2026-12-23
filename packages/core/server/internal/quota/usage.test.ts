import { limitExceeded } from '@tinycld/core/server/internal/quota/messages'
import {
    countChanges,
    counterChanges,
    type StorageSource,
} from '@tinycld/core/server/internal/quota/usage'
import { describe, expect, test, vi } from 'vitest'

const GB = 2 ** 30
const source: StorageSource = {
    package: 'widgets',
    collection: 'widgets/files',
    sizeField: 'size',
    ownerField: 'owner',
}
const row = (owner: string | null, size: number | null) => ({ owner, size })
const changesOf = (old: ReturnType<typeof row> | null, record: ReturnType<typeof row> | null) =>
    Object.fromEntries(counterChanges(source, [{ old, record }]))

describe('the change of the counters', () => {
    test('an owner change charges the new owner', () => {
        expect(changesOf(row('A', 5), row('B', 5))).toEqual({
            'widgets:': 0,
            'widgets:A': -5,
            'widgets:B': 5,
        })
    })

    test('an owner change with a new size takes the old size from the old owner', () => {
        expect(changesOf(row('A', 5), row('B', 7))).toEqual({
            'widgets:': 2,
            'widgets:A': -5,
            'widgets:B': 7,
        })
    })

    test('only the difference counts', () => {
        expect(changesOf(row('A', 5), row('A', 7))).toEqual({ 'widgets:': 2, 'widgets:A': 2 })
        expect(changesOf(row('A', 5), null)).toEqual({ 'widgets:': -5, 'widgets:A': -5 })
    })

    test('a row with no owner, or that loses it, is in the total', () => {
        expect(changesOf(null, row(null, 5))).toEqual({ 'widgets:': 5 })
        expect(changesOf(row('A', 5), row(null, 5))).toEqual({ 'widgets:': 0, 'widgets:A': -5 })
    })

    test('a source with no owner field has only the total', () => {
        const { ownerField: _, ...shared } = source
        const changes = [{ old: null, record: { size: 5 } }]
        expect([...counterChanges(shared, changes)]).toEqual([['widgets:', 5]])
    })

    // A client could make room for itself with a negative size
    test('a size below 0 and no size are 0 bytes', () => {
        for (const size of [-5, null]) {
            expect(changesOf(null, row('A', size))).toEqual({ 'widgets:': 0, 'widgets:A': 0 })
        }
    })

    test('the changes of one write are added, with the total first', () => {
        const changes = [
            { old: null, record: row('A', 3 * GB) },
            { old: row('B', 1), record: null },
            { old: null, record: row('A', 2 * GB) },
        ]
        expect([...counterChanges(source, changes)]).toEqual([
            ['widgets:', 5 * GB - 1],
            ['widgets:A', 5 * GB],
            ['widgets:B', -1],
        ])
    })

    test.each(['sizeField', 'ownerField'] as const)('a wrong name in %s is an error', field => {
        const wrong = { ...source, [field]: 'sise' }
        expect(() => counterChanges(wrong, [{ old: null, record: row('A', 5) }])).toThrow(
            'the storage of widgets/files names "sise", which is no field of it'
        )
    })
})

describe('a warning', () => {
    const MAX = Number.MAX_SAFE_INTEGER

    /** The warnings of a change of the bytes of A by `size`. */
    async function warningsOf(bytes: Record<string, number>, size: number) {
        const counters = Object.entries(bytes).map(([entry, count]) => ({
            id: entry,
            entry,
            bytes: count,
        }))
        const db = { find: () => Promise.resolve(counters), batch: () => Promise.resolve() }
        const warn = vi.fn()
        const old = size < 0 ? row('A', -size) : null
        const record = size > 0 ? row('A', size) : null
        await countChanges(db, source, [{ old, record }], warn)
        return warn.mock.calls.map(([context, , extra]) => [context, extra.entry])
    }

    // The counter of a user goes away with the user. A total never goes away.
    test('tells that a total is missing at a decrease, and not that a user is', async () => {
        expect(await warningsOf({}, -5)).toEqual([['quota.count', 'widgets:']])
        expect(await warningsOf({ 'widgets:': 9 }, -5)).toEqual([])
    })

    test('tells that a counter was too low or is too large', async () => {
        const both = [
            ['quota.count', 'widgets:'],
            ['quota.count', 'widgets:A'],
        ]
        const low = { 'widgets:': 1, 'widgets:A': 1 }
        expect(await warningsOf(low, -5)).toEqual(both)
        const large = { 'widgets:': MAX, 'widgets:A': MAX }
        expect(await warningsOf(large, 5)).toEqual(both)
    })
})

describe('the text of a refusal', () => {
    test('has the sizes', () => {
        expect(
            limitExceeded('Organization', { used: 4 * GB, limit: 5 * GB, requested: 2 * GB })
        ).toBe(
            'Organization storage limit exceeded: 4.0 GB used of 5.0 GB limit, 1.0 GB available but 2.0 GB requested'
        )
    })

    test('has 0 B, and not less, when no space is left', () => {
        for (const used of [5, 9]) {
            expect(limitExceeded('User', { used, limit: 5, requested: 1 })).toBe(
                `User storage limit exceeded: ${used} B used of 5 B limit, 0 B available but 1 B requested`
            )
        }
        expect(limitExceeded('User', { used: 0, limit: 5, requested: 6 })).toContain(': 0 B used')
    })
})
