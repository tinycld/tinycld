// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { useSelectedRow } from '@tinycld/core/client/internal/lib/search/use-selected-row'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { afterEach, expect, it } from 'vitest'

const row = (name: string, id: string): SearchRow => ({ package: name, id, title: id, at: null })

const start = (rows: SearchRow[]) => {
    const initialProps: Parameters<typeof useSelectedRow>[0] = {
        rows,
        chosen: null,
        searchId: 'one',
    }
    return renderHook(useSelectedRow, { initialProps })
}

afterEach(cleanup)

it('is the first row, and nothing with no row', () => {
    const { result, rerender } = start([])
    expect(result.current).toBeUndefined()
    const [first, second] = [row('cogs', '1'), row('cogs', '2')]
    rerender({ rows: [first, second], chosen: null, searchId: 'one' })
    expect(result.current).toBe(first)
})

it('stays on its row when a slower package puts a row above it', () => {
    const { result, rerender } = start([row('cogs', '1')])
    const rows = [row('gizmos', '9'), row('cogs', '1')]
    rerender({ rows, chosen: null, searchId: 'one' })
    expect(result.current).toBe(rows[1])
})

it('is the first row again for another search', () => {
    const { result, rerender } = start([row('cogs', '1')])
    const rows = [row('gizmos', '9'), row('cogs', '1')]
    rerender({ rows, chosen: null, searchId: 'two' })
    expect(result.current).toBe(rows[0])
})

it('is the row that the user chose, also when two packages have the same id', () => {
    const rows = [row('cogs', '1'), row('gizmos', '1')]
    const { result, rerender } = start(rows)
    rerender({ rows, chosen: { package: 'gizmos', id: '1' }, searchId: 'one' })
    expect(result.current).toBe(rows[1])
})

it('goes back to the first row when the chosen one is gone', () => {
    const rows = [row('cogs', '1')]
    const { result, rerender } = start(rows)
    rerender({ rows, chosen: { package: 'gizmos', id: '1' }, searchId: 'one' })
    expect(result.current).toBe(rows[0])
})
