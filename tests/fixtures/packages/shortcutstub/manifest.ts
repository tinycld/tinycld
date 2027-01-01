import { defineManifest } from '@ferrobase/client/manifest'

// A stand-in for a feature in the specs of core: it is in packages/ only while the e2e run lasts
export default defineManifest({
    name: 'shortcutstub',
    version: '1.0.0',
    description: 'The package with pages for the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    // An icon that no feature has: a spec then knows that the rail got it from this manifest
    client: {
        nav: { label: 'Shortcut Stub', icon: 'lightbulb', order: 999 },
        publicRoutes: 'public-routes',
        slots: {
            'core.eventSources': 'client/event-sources',
            'core.mailSenders': 'client/mail-sender',
            'core.packageKey': 'client/package-key',
        },
    },
})
