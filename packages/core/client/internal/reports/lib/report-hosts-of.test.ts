import { describe, expect, it } from 'vitest'
import { reportHostsOf } from './report-hosts-of'

const zooRoutes = {
    report: (id: string) => `zoo/reports/${id}`,
    newReport: (key: string) => `zoo/reports/new?source=${key}`,
}

describe('the query of a source', () => {
    it('is that of the entry whose prefix the source has', () => {
        const hosts = reportHostsOf([{ sourcePrefix: 'zoo.', query: () => ({ pen: 'north' }) }])
        expect(hosts.queryFor('zoo.animals')).toEqual({ pen: 'north' })
        expect(hosts.withQuery({ reportId: 'r1' }, 'zoo.keepers')).toEqual({
            reportId: 'r1',
            query: { pen: 'north' },
        })
    })

    it('leaves the call alone for another source, no source and an empty query', () => {
        const hosts = reportHostsOf([
            { sourcePrefix: 'zoo.', query: () => ({ pen: 'north' }) },
            { sourcePrefix: 'farm.', query: () => ({}) },
        ])
        const body = { reportId: 'r1' }
        expect(hosts.withQuery(body, 'farm.cows')).toBe(body)
        expect(hosts.withQuery(body, 'shop.sales')).toBe(body)
        expect(hosts.withQuery(body, undefined)).toBe(body)
    })

    it('is read at each use, so a changed value is seen', () => {
        let pen = 'north'
        const hosts = reportHostsOf([{ sourcePrefix: 'zoo.', query: () => ({ pen }) }])
        pen = 'south'
        expect(hosts.queryFor('zoo.animals')).toEqual({ pen: 'south' })
    })
})

describe('the routes of a package', () => {
    it('gives the paths of a hosted source, and null for another', () => {
        const hosts = reportHostsOf([{ sourcePrefix: 'zoo.', routes: zooRoutes }])
        expect(hosts.isHosted('zoo.animals')).toBe(true)
        expect(hosts.reportPath('zoo.animals', 'r1')).toBe('zoo/reports/r1')
        expect(hosts.newReportPath('zoo.animals')).toBe('zoo/reports/new?source=zoo.animals')
        expect(hosts.isHosted('farm.cows')).toBe(false)
        expect(hosts.reportPath('farm.cows', 'r1')).toBeNull()
        expect(hosts.newReportPath(undefined)).toBeNull()
    })
})

describe('the open targets', () => {
    it('rewrites a target under the prefix, and no longer segment', () => {
        const hosts = reportHostsOf([
            {
                sourcePrefix: 'zoo.',
                openTargets: { prefix: 'zoo', rewrite: path => `${path}?pen=north` },
            },
        ])
        expect(hosts.openTargetOf('zoo/animals/a1')).toBe('zoo/animals/a1?pen=north')
        expect(hosts.openTargetOf('zoo')).toBe('zoo?pen=north')
        expect(hosts.openTargetOf('zookeepers/k1')).toBe('zookeepers/k1')
        expect(hosts.openTargetOf('farm/cows/c1')).toBe('farm/cows/c1')
    })
})
