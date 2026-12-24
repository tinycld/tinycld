import './automation'
import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
import { provideTerms } from '@tinycld/core/server/terms/registry'
import terms from '@tinycld/termsstub/terms'

guardPackageWrites({ hooks, reject }, 'termsstub', ['termsstub/feedings'])
provideTerms('termsstub', terms)
