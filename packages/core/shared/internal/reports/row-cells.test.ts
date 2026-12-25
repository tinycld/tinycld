import { describe, expect, it } from 'vitest'
import fixture from './fixtures/group-row-cells.json'
import { endsInSubtotal, foldedSections, showsCell } from './row-cells'
import type { ResultRow } from './types'

describe('group-row-cells.json', () => {
    it.each(fixture.cases.map(c => [c.name, c] as const))('%s', (_name, c) => {
        const spec = { groups: c.groups, layout: 'layout' in c ? c.layout : [] }
        const groupOnly = c.columns.flatMap(column => ('groupOnly' in column ? [column.id] : []))
        const rows = c.rows as unknown as ResultRow[]
        const ends = rows.filter(row => row.kind === 'group' && endsInSubtotal(row, spec))
        expect(ends.map(row => row.id)).toEqual(c.endsInSubtotal)
        const shown = Object.fromEntries(
            rows.map(row => [
                row.id,
                Object.keys(row.cells)
                    .filter(key => showsCell(row, key, spec, groupOnly))
                    .sort(),
            ])
        )
        expect(shown).toEqual(c.shown)
    })
})

it('a detail row does not repeat the cell its label shows', () => {
    const row: ResultRow = {
        id: 'd',
        kind: 'detail',
        depth: 0,
        label: 'Hay',
        labelColumn: 'name',
        cells: {},
    }
    expect(showsCell(row, 'name', {}, [])).toBe(false)
    expect(showsCell(row, 'amount', {}, [])).toBe(true)
})

it('leaves out the computed row of a folded section', () => {
    const isHidden = foldedSections()
    const row = (id: string, rest: Partial<ResultRow>): ResultRow => ({
        id,
        kind: 'computed',
        depth: 0,
        label: '',
        cells: {},
        ...rest,
    })
    expect(isHidden(row('g:a', { kind: 'group', expanded: false }))).toBe(false)
    expect(isHidden(row('g:b', { kind: 'group', expanded: true }))).toBe(false)
    expect(isHidden(row('c1', { section: 'g:a' }))).toBe(true)
    expect(isHidden(row('c2', { section: 'g:b' }))).toBe(false)
    expect(isHidden(row('c3', {}))).toBe(false)
})
