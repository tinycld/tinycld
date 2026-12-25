import { describe, expect, it } from 'vitest'
import { keepSearch } from './keep-search'

describe('keepSearch', () => {
    it('adds the search params of the address, and not the id of the route', () => {
        const params = { id: 'r1', sort: 'name:desc', 'p.pen': ['north', 'south'] }
        expect(keepSearch('zoo/reports/r1', params)).toBe(
            'zoo/reports/r1?sort=name%3Adesc&p.pen=north&p.pen=south'
        )
    })

    it('keeps the params of the path', () => {
        const path = 'zoo/reports/new?source=zoo.animals'
        expect(keepSearch(path, { source: 'other', from: 'r2' })).toBe(`${path}&from=r2`)
    })

    it('adds no `?` when there is nothing to add', () => {
        expect(keepSearch('zoo/reports/r1', { id: 'r1', edit: undefined })).toBe('zoo/reports/r1')
    })
})
