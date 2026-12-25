import { describe, expect, it, vi } from 'vitest'
import { type HostEntry, reportHostsOf } from './report-hosts-of'

const zooRoutes = {
    report: (id: string) => `zoo/reports/${id}`,
    newReport: (key: string) => `zoo/reports/new?source=${key}`,
}

const ready = (host: Extract<HostEntry, { status: 'ready' }>['host']): HostEntry => ({
    status: 'ready',
    host,
})

function hostsOf(entries: Record<string, HostEntry>) {
    const onThrow = vi.fn()
    return { hosts: reportHostsOf(new Map(Object.entries(entries)), onThrow), onThrow }
}

function throws(): never {
    throw new Error('no pen')
}

describe('sourceHost', () => {
    it('gives the query and the routes of the package of the source', () => {
        const query = () => ({ pen: 'north' })
        const { hosts } = hostsOf({ zoo: ready({ routes: zooRoutes, query }) })
        expect(hosts.sourceHost('zoo.animals', 'r1')).toEqual({
            status: 'ready',
            query: { pen: 'north' },
            path: 'zoo/reports/r1',
        })
        expect(hosts.sourceHost('zoo.animals')).toMatchObject({
            path: 'zoo/reports/new?source=zoo.animals',
        })
    })

    it('is ready with nothing for a package with no entry, and for no source', () => {
        const { hosts } = hostsOf({ zoo: { status: 'pending' } })
        const nothing = { status: 'ready', query: undefined, path: null }
        expect(hosts.sourceHost('farm.cows', 'r1')).toEqual(nothing)
        expect(hosts.sourceHost(undefined, 'r1')).toEqual(nothing)
    })

    it('gives the state of an entry that is not there, only for its package', () => {
        const { hosts } = hostsOf({ zoo: { status: 'pending' }, farm: { status: 'failed' } })
        expect(hosts.sourceHost('zoo.animals')).toEqual({ status: 'pending' })
        expect(hosts.sourceHost('farm.cows')).toEqual({ status: 'failed' })
        expect(hosts.isHosted('zoo.animals')).toBe(false)
    })

    it('leaves a source on core when `hosts` of the routes says no', () => {
        const routes = { ...zooRoutes, hosts: (key: string) => key === 'zoo.animals' }
        const { hosts } = hostsOf({ zoo: ready({ routes }) })
        expect(hosts.isHosted('zoo.animals')).toBe(true)
        expect(hosts.isHosted('zoo.keepers')).toBe(false)
        expect(hosts.sourceHost('zoo.keepers', 'r1')).toMatchObject({ path: null })
    })

    it('gives no query for an empty one, and reads it at each use', () => {
        let query: Record<string, string> = {}
        const { hosts } = hostsOf({ zoo: ready({ query: () => query }) })
        expect(hosts.sourceHost('zoo.animals')).toMatchObject({ query: undefined })
        query = { pen: 'south' }
        expect(hosts.sourceHost('zoo.animals')).toMatchObject({ query: { pen: 'south' } })
    })

    it.each([
        ['query', { query: throws }],
        ['routes.report', { routes: { ...zooRoutes, report: throws } }],
        ['routes.hosts', { routes: { ...zooRoutes, hosts: throws } }],
    ])('is failed when `%s` throws, and tells it one time', (_, host) => {
        const { hosts, onThrow } = hostsOf({ zoo: ready(host) })
        expect(hosts.sourceHost('zoo.animals', 'r1')).toEqual({ status: 'failed' })
        expect(hosts.sourceHost('zoo.animals', 'r1')).toEqual({ status: 'failed' })
        expect(onThrow).toHaveBeenCalledExactlyOnceWith('zoo', expect.any(Error))
    })
})

describe('openTargetOf', () => {
    const openTarget = (path: string) => `${path}?pen=north`

    it('rewrites a target of the package of the entry, and no longer segment', () => {
        const { hosts } = hostsOf({ zoo: ready({ openTarget }) })
        expect(hosts.openTargetOf('zoo/animals/a1')).toBe('zoo/animals/a1?pen=north')
        expect(hosts.openTargetOf('zoo')).toBe('zoo?pen=north')
        expect(hosts.openTargetOf('zookeepers/k1')).toBe('zookeepers/k1')
    })

    it('gives nothing while the entry is not there, and when the rewrite throws', () => {
        const { hosts } = hostsOf({
            zoo: { status: 'pending' },
            farm: ready({ openTarget: throws }),
        })
        expect(hosts.openTargetOf('zoo/animals/a1')).toBeNull()
        expect(hosts.openTargetOf('farm/cows/c1')).toBeNull()
    })
})
