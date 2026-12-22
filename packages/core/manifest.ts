import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'core',
    version: '1.0.0',
    description: 'Accounts, settings, the UI kit and the shared parts of TinyCld',
    peerVersions: { ferrobase: '>=0.0.1 <1' },
    server: 'server/index.ts',
    config: {
        seedAnchor: {
            type: 'string',
            description:
                'The day (YYYY-MM-DD) that the dates of the seed data are offsets from. Only the first seed of a database reads it. Default: today',
        },
    },
})
