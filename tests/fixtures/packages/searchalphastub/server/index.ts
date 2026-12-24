import { log, reject, rpc } from 'ferrobase:server'
import { defineSearch } from '@tinycld/core/server/search/define-search'
import type { SourceRow } from '@tinycld/core/shared/lib/search/types'

const rows: SourceRow[] = [
    {
        id: 'alpha-1',
        title: 'Onboarding checklist',
        subtitle: 'Alpha onboarding subtitle',
        at: Date.UTC(2026, 0, 1),
    },
    {
        id: 'alpha-2',
        title: 'Quarterly roadmap review',
        subtitle: 'Alpha roadmap subtitle',
        at: Date.UTC(2026, 0, 2),
    },
    {
        id: 'alpha-3',
        title: 'Roadmap 2026 planning',
        subtitle: 'Alpha planning subtitle',
        at: Date.UTC(2026, 0, 3),
    },
    // More than one answer holds
    ...Array.from({ length: 30 }, (_, index) => ({
        id: `minutes-${index}`,
        title: `Minutes ${index}`,
        at: Date.UTC(2025, 0, index + 1),
    })),
]

// No collection and no index: the spec is about the search of the app, not about the one of the database
defineSearch({ rpc, log, reject }, 'searchalphastub', async ({ include, exclude }) => {
    if (include.includes('fail-alpha')) throw new Error('The spec asked for a failure')
    if (include.includes('flood-alpha')) {
        throw Object.assign(new Error('The spec asked for it'), { code: 'too_many_rows' })
    }
    return rows.filter(({ title, subtitle = '' }) => {
        const text = `${title} ${subtitle}`.toLowerCase()
        const has = (term: string) => text.includes(term.toLowerCase())
        return include.every(has) && !exclude.some(has)
    })
})
