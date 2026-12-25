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
    ])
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
