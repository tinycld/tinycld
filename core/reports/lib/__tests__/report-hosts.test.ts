import { afterEach, describe, expect, it } from 'vitest'
import { registerReportQuery, reportQueryFor, withQuery, withReportQuery } from '../report-hosts'

const cleanups: (() => void)[] = []
afterEach(() => {
    for (const undo of cleanups.splice(0)) undo()
})

describe('reportQueryFor', () => {
    it('gives the query of the registered prefix', () => {
        cleanups.push(registerReportQuery('zoo.', () => ({ pen: 'north' })))
        expect(reportQueryFor('zoo.animals')).toEqual({ pen: 'north' })
    })
    it('gives nothing for another source, no source, or an empty query', () => {
        cleanups.push(registerReportQuery('zoo.', () => ({})))
        expect(reportQueryFor('zoo.animals')).toBeUndefined()
        expect(reportQueryFor('farm.cows')).toBeUndefined()
        expect(reportQueryFor(undefined)).toBeUndefined()
    })
    it('reads the getter on every call, so a changed value is seen', () => {
        let pen = 'north'
        cleanups.push(registerReportQuery('zoo.', () => ({ pen })))
        pen = 'south'
        expect(reportQueryFor('zoo.animals')).toEqual({ pen: 'south' })
    })
    it('unregisters', () => {
        const undo = registerReportQuery('zoo.', () => ({ pen: 'north' }))
        undo()
        expect(reportQueryFor('zoo.animals')).toBeUndefined()
    })
})

describe('withReportQuery', () => {
    it('adds the query of the source the call reads', () => {
        cleanups.push(registerReportQuery('zoo.', () => ({ pen: 'north' })))
        expect(withReportQuery({ reportId: 'r1' }, 'zoo.keepers')).toEqual({
            reportId: 'r1',
            query: { pen: 'north' },
        })
    })
    it('leaves the call alone, with no query key, for a source with no query', () => {
        cleanups.push(registerReportQuery('zoo.', () => ({ pen: 'north' })))
        const source = { reportId: 'r1' }
        expect(withReportQuery(source, 'farm.cows')).toBe(source)
        expect(withReportQuery(source, undefined)).toBe(source)
    })
})

describe('withQuery', () => {
    it('adds sorted, encoded params', () => {
        expect(withQuery('/api/reports/run', { pen: 'a b', area: 'x&y' })).toBe(
            '/api/reports/run?area=x%26y&pen=a%20b'
        )
    })
    it('leaves the path alone without a query', () => {
        expect(withQuery('/api/reports/run', undefined)).toBe('/api/reports/run')
    })
})
