import { defineManifest } from '@ferrobase/client/manifest'

// The public page of a share link needs a package with links and files. It is also the package with shares that the app
// opens for a guest with no level.
export default defineManifest({
    name: 'sharestub',
    version: '1.0.0',
    description: 'The package with share links for the spec of the public page',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        nav: { label: 'Share Stub', icon: 'link', order: 1003 },
        publicRoutes: 'public-routes',
        slots: { 'core.guestShares': 'client/guest-shares' },
    },
})
