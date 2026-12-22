import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'core',
    version: '1.0.0',
    description: 'Accounts, settings, the UI kit and the shared parts of TinyCld',
    peerVersions: { ferrobase: '>=0.0.1 <1' },
    server: 'server/index.ts',
})
