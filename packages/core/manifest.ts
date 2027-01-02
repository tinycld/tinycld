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
    // A person enters the address of a webhook in a rule. The server still refuses each private address, but not one in a
    // range of `fetch.allowCidr`: each member can then post to that range
    capabilities: { fetch: ['*'] },
    client: {
        slotTypes: {
            ...sidebarSlots,
            contactSuggestions: 'client/lib/contact-suggestions/types#ContactSuggestionsEntry',
            eventSources: 'client/lib/event-sources/types#EventSources',
            formHosts: 'client/lib/forms/host-ui#FormHostContribution',
            groupDrawer: 'client/lib/groups/group-panel#GroupDrawerPanel',
            groupMemberRemoval: 'client/lib/groups/removal-notice#GroupMemberRemovalNotice',
            guestShares: 'client/lib/members/guest-shares#GuestShares',
            issueAddress: 'client/lib/help/types#IssueAddress',
            mailSenders: 'client/lib/setup/types#MailSender',
            memberDrawer: 'client/lib/members/member-panel#MemberDrawerPanel',
            notificationTypes: 'client/lib/notify/notification-types#NotificationTypes',
            notifyEvents: 'client/lib/notify/registry#PackageNotifyEvents',
            previews: 'client/file-viewer/types#PreviewContribution',
            recordPickers: 'client/lib/automation/record-pickers#RecordPickers',
            packageKey: 'client/lib/shortcuts/package-key#PackageKey',
            reportHost: 'client/reports/lib/report-hosts#ReportHostContribution',
            reportPanels: 'client/reports/lib/report-panels#ReportPanelContribution',
            search: 'shared/lib/search/types#SearchContribution',
            setupSteps: 'client/lib/setup/types#SetupStep',
            setupTeam: 'client/lib/setup/types#SetupTeamPart',
            terms: 'shared/lib/terms#PackageTerms',
        },
    },
    secrets: {
        classifierApiKey: {
            description:
                'The API key of OpenRouter, for the classifier. Each classification has a cost. Without it, the classifier is off',
        },
    },
    config: {
        classifierEndpoint: {
            type: 'string',
            default: 'https://openrouter.ai/api/alpha/decisions',
            description:
                'The address that gets the requests of the classifier, with the key. It must be https, or http on this machine, with no user name in it. Default: OpenRouter',
        },
        orgStorageLimitBytes: {
            type: 'int',
            default: 0,
            description:
                'The storage limit of the organization, in bytes. 0 is no limit, and a negative number is 0. Default: 0',
        },
        maxUsers: {
            type: 'int',
            default: 0,
            description:
                'The number of users that the organization can have. A guest does not count. 0 is no limit, and a negative number is 0. Default: 0',
        },
        shareDownloadsPerLink: {
            type: 'int',
            default: 0,
            description:
                'The downloads that a share link permits in its life. Views, and new reads of a counted download in its 10 minutes, do not count: it is no limit of traffic. 0 or less is no limit. Default: 0',
        },
        shareDownloadsPerLinkPerDay: {
            type: 'int',
            default: 0,
            description:
                'The downloads that a share link permits in one day. Views, and new reads of a counted download in its 10 minutes, do not count: it is no limit of traffic. 0 or less is no limit. Default: 0',
        },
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
