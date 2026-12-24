import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'searchbetastub',
    version: '1.0.0',
    description: 'The second package with rows for the spec of the search',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        nav: { label: 'Search Beta', icon: 'tag', order: 1002 },
        slots: { 'core.search': 'client/search' },
    },
})
