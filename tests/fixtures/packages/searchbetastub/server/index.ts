import { log, reject, rpc } from 'ferrobase:server'
import { defineSearch } from '@tinycld/core/server/search/define-search'
import type { SourceRow } from '@tinycld/core/shared/lib/search/types'

const rows: SourceRow[] = [
    {
        id: 'beta-1',
        title: 'Design review: new onboarding flow',
        subtitle: 'Beta onboarding subtitle',
        at: Date.UTC(2026, 1, 1),
    },
    {
        id: 'beta-2',
        title: 'Budget review',
        subtitle: 'Beta budget subtitle',
        at: Date.UTC(2026, 1, 2),
    },
    // The terms that make the other package fail
    {
        id: 'beta-3',
        title: 'Notes on fail-alpha and flood-alpha',
        subtitle: 'Beta failure subtitle',
        at: Date.UTC(2026, 1, 3),
    },
]

defineSearch({ rpc, log, reject }, 'searchbetastub', async ({ include, exclude }) =>
    rows.filter(({ title, subtitle = '' }) => {
        const text = `${title} ${subtitle}`.toLowerCase()
        const has = (term: string) => text.includes(term.toLowerCase())
        return include.every(has) && !exclude.some(has)
    })
)
