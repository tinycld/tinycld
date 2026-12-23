import { limitExceeded } from '@tinycld/core/server/internal/quota/messages'
import { counterChanges, type StorageSource } from '@tinycld/core/server/internal/quota/usage'
import { describe, expect, test } from 'vitest'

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
