import { describe, expect, it } from 'vitest'
import { withQuery } from './report-hosts'

describe('withQuery', () => {
    it('adds sorted, encoded params', () => {
        expect(withQuery('/api/reports/run', { pen: 'a b', area: 'x&y' })).toBe(
            '/api/reports/run?area=x%26y&pen=a%20b'
        )
    })

    it('leaves the path alone without a query', () => {
        expect(withQuery('/api/reports/run', undefined)).toBe('/api/reports/run')
        expect(withQuery('/api/reports/run', {})).toBe('/api/reports/run')
    })
})
