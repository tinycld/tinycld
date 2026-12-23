import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'core',
    version: '1.0.0',
    description: 'Accounts, settings, the UI kit and the shared parts of TinyCld',
    peerVersions: { ferrobase: '>=0.0.1 <1' },
    server: 'server/index.ts',
    config: {
        sentryDsn: {
            type: 'string',
            description:
                'The Sentry DSN for the errors of the app. Each visitor can read it. Also add its origin to connect-src in http.csp. Default: no reports',
        },
        environment: {
            type: 'string',
            default: 'production',
            description: 'The environment that the error reports of the app name',
        },
        seedAnchor: {
            type: 'string',
            description:
                'The day (YYYY-MM-DD) that the dates of the seed data are offsets from. Only the first seed of a database reads it. Default: today',
        },
    },
})
