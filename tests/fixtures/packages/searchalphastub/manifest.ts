import { defineManifest } from '@ferrobase/client/manifest'

// The search needs two packages with rows. This one can also fail (`server/index.ts`).
export default defineManifest({
    name: 'searchalphastub',
    version: '1.0.0',
    description: 'The first package with rows for the spec of the search',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        nav: { label: 'Search Alpha', icon: 'box', order: 1001 },
        slots: {
            'core.contactSuggestions': 'client/contact-suggestions',
            'core.search': 'client/search',
        },
    },
})
