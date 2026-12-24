import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'zoo',
    version: '1.0.0',
    description: 'The ledger of the speed gate of reports',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
})
