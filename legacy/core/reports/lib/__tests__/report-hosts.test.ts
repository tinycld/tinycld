import { afterEach, describe, expect, it } from 'vitest'
import {
    hostedNewReportPath,
    hostedReportPath,
    isHostedSource,
    openTargetOf,
    registerOpenTarget,
    registerReportQuery,
    registerReportRoutes,
    reportQueryFor,
    withQuery,
    withReportQuery,
} from '../report-hosts'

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

describe('hosted routes', () => {
    it('opens a hosted source on its package route', () => {
        cleanups.push(
            registerReportRoutes('zoo.', {
                report: id => `zoo/reports/${id}`,
                newReport: key => `zoo/reports/new?source=${key}`,
            })
        )
        expect(isHostedSource('zoo.animals')).toBe(true)
        expect(hostedReportPath('zoo.animals', 'r1')).toBe('zoo/reports/r1')
        expect(hostedNewReportPath('zoo.animals')).toBe('zoo/reports/new?source=zoo.animals')
        expect(hostedReportPath('farm.cows', 'r1')).toBeNull()
        expect(isHostedSource(undefined)).toBe(false)
    })
})

describe('openTargetOf', () => {
    it('rewrites a target under the registered prefix', () => {
        cleanups.push(registerOpenTarget('zoo', path => path.replace(/^zoo\//, 'zoo/north/')))
        expect(openTargetOf('zoo/animals/a1')).toBe('zoo/north/animals/a1')
    })
    it('leaves other targets, and a prefix that only starts a longer segment', () => {
        cleanups.push(registerOpenTarget('zoo', () => 'rewritten'))
        expect(openTargetOf('farm/cows/c1')).toBe('farm/cows/c1')
        expect(openTargetOf('zookeepers/k1')).toBe('zookeepers/k1')
        expect(openTargetOf('zoo')).toBe('rewritten')
        expect(openTargetOf('zoo?pen=north')).toBe('rewritten')
    })
    it('calls the rewrite on every open, so a changed value is seen', () => {
        let pen = 'north'
        cleanups.push(registerOpenTarget('zoo', path => `${path}?pen=${pen}`))
        pen = 'south'
        expect(openTargetOf('zoo/animals/a1')).toBe('zoo/animals/a1?pen=south')
    })
    it('unregisters', () => {
        const undo = registerOpenTarget('zoo', () => 'rewritten')
        undo()
        expect(openTargetOf('zoo/animals/a1')).toBe('zoo/animals/a1')
    })
})
