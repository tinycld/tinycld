import { mergeRows } from '@tinycld/core/shared/internal/lib/search/merge-rows'
import type { SourceRow } from '@tinycld/core/shared/lib/search/types'
import { describe, expect, test } from 'vitest'

const row = (id: string, at: number | null, title = 'Plan'): SourceRow => ({ id, title, at })
const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

describe('mergeRows', () => {
    test('gives each row the name of its package', () => {
        const [first] = mergeRows([{ name: 'alpha', order: 1, rows: [row('a', 1)] }])
        expect(first).toEqual({ package: 'alpha', id: 'a', title: 'Plan', at: 1 })
    })

    test('goes from new to old over all packages, and a row with no date is last', () => {
        const rows = mergeRows([
            { name: 'alpha', order: 1, rows: [row('a3', 3), row('a1', 1)] },
            { name: 'beta', order: 2, rows: [row('b2', 2), row('none', null), row('old', -5)] },
        ])
        expect(idsOf(rows)).toEqual(['a3', 'b2', 'a1', 'old', 'none'])
    })

    test('uses the order of the package, then the title, then the id for one date', () => {
        const rows = mergeRows([
            { name: 'beta', order: 2, rows: [row('b', 1, 'Alpha')] },
            { name: 'alpha', order: 1, rows: [row('z', 1), row('y', 1), row('x', 1, 'Zebra')] },
        ])
        expect(idsOf(rows)).toEqual(['y', 'z', 'x', 'b'])
    })

    test('does the same for the rows with no date', () => {
        const rows = mergeRows([
            { name: 'beta', order: 2, rows: [row('b', null)] },
            { name: 'alpha', order: 1, rows: [row('a', null)] },
        ])
        expect(idsOf(rows)).toEqual(['a', 'b'])
    })

    test('does not change the rows that it gets', () => {
        const rows = [row('old', 1), row('new', 2)]
        mergeRows([{ name: 'alpha', order: 1, rows }])
        expect(idsOf(rows)).toEqual(['old', 'new'])
    })

    test('puts the rows with exactly the given title first', () => {
        const parts = [
            {
                name: 'alpha',
                order: 1,
                rows: [row('new', 3, 'Plan B'), row('other', 2, 'My plan')],
            },
            {
                name: 'beta',
                order: 2,
                rows: [row('exact', 1, 'PLAN  b'), row('none', null, 'Plan B')],
            },
        ]
        expect(idsOf(mergeRows(parts, ' plan b '))).toEqual(['new', 'exact', 'none', 'other'])
    })
})
