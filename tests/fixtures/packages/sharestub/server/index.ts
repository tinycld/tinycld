import './share'
import './owner'
import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

// The slot `core.guestShares` and a share function come together. No client writes a document, so this one permits nothing
guardPackageWrites({ hooks, reject }, 'sharestub', ['sharestub/documents'], {
    ofShares: { 'sharestub/documents': { update: () => false } },
})
