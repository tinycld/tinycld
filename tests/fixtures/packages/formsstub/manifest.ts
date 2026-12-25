import { defineManifest } from '@ferrobase/client/manifest'

// A package with form hosts, which is the example for each package that has them. The server code gives the hosts of
// `shared/hosts.ts` to core at its load, and the slot gives the same data to the app.
export default defineManifest({
    name: 'formsstub',
    version: '1.0.0',
    description: 'The package with form hosts for the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        nav: { label: 'Forms Stub', icon: 'clipboard-list', order: 1004 },
        slots: { 'core.formHosts': 'client/form-slot' },
    },
})
