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
    // A person enters the address of a webhook in a rule. The server still refuses each private address
    capabilities: { fetch: ['*'] },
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
        privacyUrl: {
            type: 'string',
            description:
                'The https address of the privacy policy on the About screen. Each visitor can read it. Default: the policy of TinyCld',
        },
        sourceUrl: {
            type: 'string',
            description:
                'The https address of the source code on the About screen. Set it when this server runs changed code. Each visitor can read it. Default: the code of TinyCld',
        },
    },
})
