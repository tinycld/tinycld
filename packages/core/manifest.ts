import { defineManifest } from '@ferrobase/client/manifest'

const SIDEBAR_PART = 'client/components/sidebar-primitives/SidebarSlot#SidebarContribution'

/** The places in the sidebars of the packages where another package adds a part. The name says what is above it. */
const sidebarSlots = {
    sidebarAfterCalendars: SIDEBAR_PART,
    sidebarAfterLabels: SIDEBAR_PART,
    sidebarAfterNavigation: SIDEBAR_PART,
    sidebarAfterNew: SIDEBAR_PART,
    sidebarAfterReports: SIDEBAR_PART,
    sidebarAfterTree: SIDEBAR_PART,
}

export default defineManifest({
    name: 'core',
    version: '1.0.0',
    description: 'Accounts, settings, the UI kit and the shared parts of TinyCld',
    peerVersions: { ferrobase: '>=0.0.1 <1' },
    server: 'server/index.ts',
    client: {
        slotTypes: { ...sidebarSlots, issueAddress: 'client/lib/help/types#IssueAddress' },
    },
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
    },
})
