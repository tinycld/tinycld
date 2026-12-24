import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'searchalpha',
    version: '1.0.0',
    description: 'Rows for the spec of the search',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    client: {
        nav: { label: 'Search Alpha', icon: 'box', order: 990 },
        slots: { 'core.search': 'client/search' },
    },
})
