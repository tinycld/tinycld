import { defineManifest } from '@ferrobase/client/manifest'

// A package that only the tests of core link into `packages/`. `docs/automation.md` shows its server code
export default defineManifest({
    name: 'automationstub',
    version: '1.0.0',
    description: 'A package of the tests, for the automation of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    server: 'server/index.ts',
    client: {
        nav: { label: 'Automation Stub', icon: 'wrench', order: 1001 },
        // `account-`: the screen is for each user. The other one is for an owner or an admin
        settings: [
            { id: 'account-taxonomy', label: 'Gizmo labels', component: 'settings/taxonomy' },
            { id: 'shelves', label: 'Gizmo shelves', component: 'settings/shelves' },
        ],
        slots: { 'core.recordPickers': 'client/record-pickers' },
    },
    secrets: { probe: { description: 'The secret of the webhook source `probe`' } },
})
