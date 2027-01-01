import { defineManifest } from '@ferrobase/client/manifest'

// A second stand-in for a feature, for what needs two of them. It does not depend on the first one.
export default defineManifest({
    name: 'notestub',
    version: '1.0.0',
    description: 'The second package of the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        nav: { label: 'Note Stub', icon: 'notebook', order: 1000 },
        slots: {
            'core.eventSources': 'client/event-sources',
            'core.mailSenders': 'client/mail-sender',
            'core.notificationTypes': 'client/notification-types',
            'core.notifyEvents': 'client/notify-events',
            'core.sidebarAfterNavigation': 'sidebar/note',
        },
    },
})
