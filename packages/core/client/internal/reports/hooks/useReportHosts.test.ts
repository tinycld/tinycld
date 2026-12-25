import type { SlotEntry } from 'ferrobase:packages'
import type { ReportHostContribution } from '@tinycld/core/client/reports/lib/report-hosts'
import { describe, expect, it, vi } from 'vitest'
import { loadReportHost } from './useReportHosts'

vi.mock('ferrobase:packages', () => ({ slot: () => [], packages: [] }))

function entry(load: () => Promise<unknown>): SlotEntry<ReportHostContribution> {
    return {
        slot: 'core.reportHost',
        package: 'zoo',
        order: 0,
        load: load as SlotEntry<ReportHostContribution>['load'],
    }
}

const giving = (value: unknown) => entry(async () => ({ default: value }))

describe('loadReportHost', () => {
    it('gives the default export of the entry', async () => {
        const query = () => ({ pen: 'north' })
        const host = await loadReportHost(giving({ sourcePrefix: 'zoo.', query }))
        expect(host).toMatchObject({ sourcePrefix: 'zoo.', query })
    })

    it('gives null for an entry that does not load', async () => {
        const missing = entry(async () => {
            throw new Error('no file')
        })
        expect(await loadReportHost(missing)).toBeNull()
    })

    it.each([
        ['no object', 3],
        ['no prefix', { query: () => ({}) }],
        ['routes with no `newReport`', { sourcePrefix: 'zoo.', routes: { report: () => '' } }],
        ['a query that is no function', { sourcePrefix: 'zoo.', query: { pen: 'north' } }],
        ['targets with no rewrite', { sourcePrefix: 'zoo.', openTargets: { prefix: 'zoo' } }],
    ])('gives null for %s', async (_, value) => {
        expect(await loadReportHost(giving(value))).toBeNull()
    })
})
