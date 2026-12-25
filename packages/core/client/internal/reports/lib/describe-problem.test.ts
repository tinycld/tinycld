import { describe, expect, it } from 'vitest'
import { describeProblem } from './describe-problem'

const said = (path: string) => describeProblem({ path, code: 'invalid', message: 'is wrong' })

describe('describeProblem', () => {
    it('names the part of the definition that the path is in', () => {
        expect(said('columns.2.id')).toBe('Column 3: is wrong')
        expect(said('params.0')).toBe('Asked value 1: is wrong')
        expect(said('display.layouts.1.width')).toBe('Arrangement 2: is wrong')
        expect(said('display.columns.total.width')).toBe('Column total: is wrong')
        expect(said('display.oneLine')).toBe('One line: is wrong')
        expect(said('filter.args.0')).toBe('Filter: is wrong')
        expect(said('pivot')).toBe('Pivot: is wrong')
        expect(said('detail.label')).toBe('Row label: is wrong')
        expect(said('source')).toBe('is wrong')
    })
})
