import { defineManifest } from '@ferrobase/client/manifest'

// A package with terms, which the owner must accept. It has one of each thing that core hides until then.
export default defineManifest({
    name: 'termsstub',
    version: '1.0.0',
    description: 'The package with terms for the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    server: 'server/index.ts',
    client: {
        nav: { label: 'Terms Stub', icon: 'clipboard', order: 1002 },
        settings: [{ id: 'general', label: 'Terms Stub Panel', component: 'settings/general' }],
        slots: {
            'core.terms': 'terms',
            'core.sidebarAfterNavigation': 'sidebar/feeding',
            'core.setupSteps': 'setup/step',
            'core.search': 'client/search',
        },
    },
})
