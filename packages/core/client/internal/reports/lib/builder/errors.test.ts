import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, it } from 'vitest'
import { firstRefused, problemsFor, problemsFromError, sectionOf } from './errors'

describe('the first refused part of a draft', () => {
    it('is in the first section of the builder, with the field that can take the focus', () => {
        expect(firstRefused({ groups: {}, title: {} })).toEqual({
            section: 'details',
            field: 'title',
        })
        expect(firstRefused({ groups: {}, detailLabel: {} })).toEqual({ section: 'columns' })
        expect(firstRefused({ display: { columns: {} } })).toEqual({ section: 'columns' })
        expect(firstRefused({ display: { oneLine: {} } })).toEqual({ section: 'arrange' })
        expect(firstRefused({ sort: {} })).toEqual({ section: 'group' })
        expect(firstRefused({})).toBeNull()
    })
})

describe('builder errors', () => {
    it('puts each spec path in its builder section', () => {
        expect(sectionOf('columns.2.path.1.link')).toBe('columns')
        expect(sectionOf('filter.args.0')).toBe('filter')
        expect(sectionOf('params.0.default')).toBe('filter')
        expect(sectionOf('groups.1.bucket')).toBe('group')
        expect(sectionOf('sort.0.col')).toBe('group')
        expect(sectionOf('pivot.cell')).toBe('pivot')
        expect(sectionOf('layout.3.formula')).toBe('layout')
        expect(sectionOf('detail.label')).toBe('columns')
        expect(sectionOf('display.layouts.0.cells.1')).toBe('arrange')
        expect(sectionOf('source')).toBe('details')
        expect(sectionOf('title')).toBe('details')
        expect(sectionOf('spec')).toBe('details')
    })

    it('reads a save refusal and filters it by section', () => {
        const error = new FerrobaseError('rejected', 'A report needs a title.', undefined, {
            reason: 'title_required',
            field: 'title',
        })
        const problems = problemsFromError(error)
        expect(problemsFor('details', problems)).toEqual([
            { path: 'title', code: '', message: 'A report needs a title.' },
        ])
        expect(problemsFor('columns', problems)).toEqual([])
    })

    it('gives no problem for a refusal that names no field', () => {
        expect(problemsFromError(new FerrobaseError('offline', 'No server'))).toEqual([])
    })

    it('shows a column fit problem under Columns and a width problem under Arrange', () => {
        expect(sectionOf('display.columns.amount.minWidth')).toBe('columns')
        expect(sectionOf('display.oneLine.minWidth')).toBe('arrange')
    })
})
