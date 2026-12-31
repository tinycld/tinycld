import type { SlotEntry } from 'ferrobase:packages'
import type { ReportPanelContribution } from '@tinycld/core/client/reports/lib/report-panels'
import { describe, expect, it, vi } from 'vitest'
import { loadPanels } from './use-report-panels'

vi.mock('ferrobase:packages', () => ({ slot: () => [], packages: [] }))

const Panel = () => null

function entry(name: string, contribution: unknown): SlotEntry<ReportPanelContribution> {
    const load = async () => ({ default: contribution as ReportPanelContribution })
    return { slot: 'core.reportPanels', package: name, order: 0, load }
}

const panel = (path: unknown) => ({ path, load: async () => ({ default: Panel }) })

describe('loadPanels', () => {
    it('names each panel by its package and path, and leaves out a wrong entry', async () => {
        const panels = await loadPanels([
            entry('gizmos', panel('history')),
            entry('gizmos', panel('audit/log')),
            entry('widgets', panel('history')),
            // Each of these is left out: a path that no row can name, no component, and a path a second time
            entry('gizmos', panel('/history')),
            entry('gizmos', panel('a/../b')),
            entry('gizmos', panel('')),
            entry('widgets', { path: 'other' }),
            entry('gizmos', panel('history')),
        ])
        expect(panels.map(p => `${p.slug}/${p.path}`)).toEqual([
            'gizmos/history',
            'gizmos/audit/log',
            'widgets/history',
        ])
    })

    it('loads an entry one time, and one that failed again', async () => {
        const good = entry('gizmos', panel('history'))
        const load = vi
            .fn<SlotEntry<ReportPanelContribution>['load']>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ default: panel('later') as ReportPanelContribution })
        const flaky = { slot: 'core.reportPanels', package: 'widgets', order: 0, load }
        const first = await loadPanels([good, flaky])
        expect(first.map(p => p.path)).toEqual(['history'])
        const second = await loadPanels([good, flaky])
        expect(second.map(p => p.path)).toEqual(['history', 'later'])
        expect(second[0]).toBe(first[0])
        await loadPanels([good, flaky])
        expect(load).toHaveBeenCalledTimes(2)
    })
})
