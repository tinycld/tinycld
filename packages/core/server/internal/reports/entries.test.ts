import type { ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { beforeEach, expect, test, vi } from 'vitest'

const source = (key: string): ReportSource => ({
    key,
    label: 'Teams',
    reads: { collection: 'zoo/teams' },
    fields: [],
    links: [],
})
const report = (key: string) => ({ key, title: 'Teams', spec: {}, revision: 1 })

let registry: typeof import('@tinycld/core/server/reports/registry')
let entries: typeof import('@tinycld/core/server/internal/reports/entries')
const post = vi.fn()
const server = { routes: { get: post, post, put: post, patch: post, delete: post } }

// The lists are of one start of the server code
beforeEach(async () => {
    vi.resetModules()
    post.mockClear()
    registry = await import('@tinycld/core/server/reports/registry')
    entries = await import('@tinycld/core/server/internal/reports/entries')
})

test('core gives no source', () => {
    expect(entries.providedReports()).toEqual({ sources: [], shipped: [] })
})

test('core reads what a package gave', () => {
    registry.provideReportSource(server, source('zoo.teams'))
    registry.provideShippedReport(report('zoo.all_teams'))
    expect(entries.providedReports()).toEqual({
        sources: [source('zoo.teams')],
        shipped: [report('zoo.all_teams')],
    })
})

test('a package gets its addresses one time', () => {
    registry.provideReportSource(server, source('zoo.teams'))
    registry.provideReportSource(server, source('zoo.pens'))
    expect(post.mock.calls.map(([path]) => path)).toEqual([
        '/reports/run',
        '/reports/param-options',
        '/reports/export',
        '/reports/email',
    ])
})

// A source with the key of another package takes no address from it, and gives the package no second one
test('each package gets its addresses at its own routes, whatever keys it gives', () => {
    const other = vi.fn()
    const yaks = { routes: { get: other, post: other, put: other, patch: other, delete: other } }
    registry.provideReportSource(server, source('yaks.herd'))
    registry.provideReportSource(server, source('zoo.teams'))
    registry.provideReportSource(yaks, source('yaks.barns'))
    expect(post).toHaveBeenCalledTimes(4)
    expect(other).toHaveBeenCalledTimes(4)
})

test('the check reads the keys and the list stays open', () => {
    registry.provideReportSource(server, source('zoo.teams'))
    expect(entries.sourceKeys()).toEqual(['zoo.teams'])
    registry.provideReportSource(server, source('zoo.pens'))
    expect(entries.sourceKeys()).toEqual(['zoo.teams', 'zoo.pens'])
})

test.each(['Teams', 'teams', 'zoo.', 'zoo.Teams', 'zoo.a.b'])('%s is no key', key => {
    expect(() => registry.provideReportSource(server, source(key))).toThrow(key)
    expect(() => registry.provideShippedReport(report(key))).toThrow(key)
    expect(post).not.toHaveBeenCalled()
})

test('a key is there one time', () => {
    registry.provideReportSource(server, source('zoo.teams'))
    expect(() => registry.provideReportSource(server, source('zoo.teams'))).toThrow('is registered')
})

test('a call after the load is refused', () => {
    entries.providedReports()
    const late = 'while the server code loads'
    expect(() => registry.provideReportSource(server, source('zoo.teams'))).toThrow(late)
    expect(() => registry.provideShippedReport(report('zoo.all'))).toThrow(late)
})
