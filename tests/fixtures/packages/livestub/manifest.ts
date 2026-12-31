import { defineManifest } from '@ferrobase/client/manifest'

// The pages for the live documents of core. With no `nav`, the rail and the tab bar of the other specs stay as they are.
export default defineManifest({
    name: 'livestub',
    version: '1.0.0',
    description: 'The package with a live document for the spec of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
})
