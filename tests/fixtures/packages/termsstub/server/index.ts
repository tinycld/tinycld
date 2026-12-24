import './automation'
import { hooks, log, reject, rpc } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
import { defineSearch } from '@tinycld/core/server/search/define-search'
import { provideTerms } from '@tinycld/core/server/terms/registry'
import terms from '@tinycld/termsstub/terms'

guardPackageWrites({ hooks, reject }, 'termsstub', ['termsstub/feedings'])
provideTerms('termsstub', terms)
// One row for each search, so the app must not ask while the package is closed
defineSearch({ rpc, log, reject }, 'termsstub', async () => [
    { id: 'feeding', title: 'Terms stub row', at: Date.UTC(2026, 0, 1) },
])
