import { usePackage } from '@ferrobase/client/react'
import { eq, isNull, not, or } from '@tanstack/db'
import { useClosedPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { useSetPageParams } from '@tinycld/core/client/internal/lib/page-params'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useOrgHref } from '@tinycld/core/client/lib/org-routes'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useReportCatalog } from '@tinycld/core/client/reports/hooks/useReportCatalog'
import schema from '@tinycld/core/schema'
import { useParams } from 'one'
import { type ReportAccess, reportAccess, rolesByReport } from '../lib/access'
import { hubRows, slugOfSource } from '../lib/hub-rows'
import { useReportUIStore } from '../stores/report-ui-store'
import { type HubFilter, type HubReport, useHubList } from './useHubList'
import { useReportHosts } from './useReportHosts'

export type { HubReport }

export const HUB_TABS = [
    { id: 'mine', label: 'Mine' },
    { id: 'shared', label: 'Shared with me' },
    { id: 'published', label: 'Published' },
] as const
export type HubTab = (typeof HUB_TABS)[number]['id']

/**
 * What the hub lists: one tab, or (with `?package=<name>`) every report of that package the reader can open, in one list
 * with no tabs: a package's link must not make its readers guess whether a report is theirs, shared or published.
 */
export type HubView = HubTab | 'package'

const PACKAGE_NAME = /^[a-z][a-z0-9-]*$/

function tabOf(value: unknown): HubTab {
    return HUB_TABS.find(tab => tab.id === value)?.id ?? 'mine'
}

export interface HubRow {
    report: HubReport
    access: ReportAccess
}

/** The shares that give the reader a report: see `isMyShare`, which the query does on the server. */
function useMyShares() {
    const shares = usePackage('core').collection(schema.report_shares)
    const mine = useMyLiveQuery(
        (q, { userId }) =>
            q
                .from({ share: shares })
                .where(({ share }) => or(eq(share.user, userId), not(isNull(share.group_id)))),
        { queryKey: ['reports.hub.my-shares'] }
    )
    return {
        shares: mine.data ?? [],
        isError: mine.isLoadingError || mine.isCrashed,
        isReady: mine.isReady,
        retry: () => reloadQuery(shares, mine.collection),
    }
}

function filterOf(view: HubView, input: { userId: string; packageName: string }): HubFilter {
    if (view === 'mine') return { kind: 'mine', userId: input.userId }
    if (view === 'published') return { kind: 'published' }
    if (view === 'package') return { kind: 'package', name: input.packageName }
    return { kind: 'shared', userId: input.userId }
}

/** The list of the shared tab has each report of another user that the reader can open. */
function ofView(view: HubView, reports: HubReport[], myShares: readonly { report: string }[]) {
    if (view !== 'shared') return reports
    const shared = new Set(myShares.map(share => share.report))
    return reports.filter(report => shared.has(report.id))
}

export function useReportsHub() {
    const search = useParams<{ tab?: string; package?: string }>()
    const setParams = useSetPageParams()
    const tab = tabOf(search.tab)
    const packageName =
        typeof search.package === 'string' && PACKAGE_NAME.test(search.package)
            ? search.package
            : null
    const view: HubView = packageName ? 'package' : tab
    const { user } = useAuth()
    const role = useCurrentRole()
    const orgHref = useOrgHref()
    const catalog = useReportCatalog()
    const apps = useSortedPackages()
    const closed = useClosedPackages()
    const startVisit = useReportUIStore(s => s.startVisit)

    const myShares = useMyShares()
    const list = useHubList(filterOf(view, { userId: user.id, packageName: packageName ?? '' }))
    const roles = rolesByReport(
        myShares.shares.map(share => ({ report: share.report, role: share.role }))
    )
    const order = view === 'published' || view === 'package' ? 'title' : 'updated'
    const listed = ofView(view, list.reports, myShares.shares)
    // Until the hosts are there, the hub cannot know which reports it must not list
    const hosts = useReportHosts()
    const shown = hosts ? hubRows(listed, order, closed, hosts.isHosted) : []
    const rows: HubRow[] = shown.map(report => ({
        report,
        access: reportAccess({
            owner: report.owner,
            published: report.published,
            shippedKey: report.shippedKey,
            isBroken: report.isBroken,
            userId: user.id,
            roles: roles.get(report.id) ?? [],
            isAdmin: role.isAdmin,
        }),
    }))

    // What New report offers: in a package view its sources only, and never one that the hub does not list
    const sources = catalog.sources.filter(source => {
        const from = slugOfSource(source)
        if (packageName !== null && from !== packageName) return false
        return !closed.has(from) && hosts !== null && !hosts.isHosted(source.key)
    })

    const isError = list.isError || myShares.isError || role.isError
    const isReady = list.isReady && myShares.isReady && role.isReady && hosts !== null
    const loadState = isReady ? 'ready' : 'loading'

    return {
        view,
        tab,
        setTab: (next: HubTab) => setParams({ tab: next === 'mine' ? undefined : next }),
        rows: isError ? [] : rows,
        state: isError ? ('error' as const) : (loadState as 'ready' | 'loading'),
        retry: () => {
            Promise.all([list.retry(), myShares.retry(), role.retry()]).catch(error =>
                logFailure('reports.hub', error)
            )
        },
        sourceLabel: (key: string) => catalog.byKey.get(key)?.label ?? key,
        sources,
        isCatalogReady: catalog.isReady && hosts !== null,
        isCatalogError: catalog.isError,
        retryCatalog: catalog.retry,
        onNew: (source: string) => openPage(orgHref('reports/new', { source })),
        packageName,
        packageLabel: apps.find(app => app.package === packageName)?.label ?? packageName ?? '',
        onShowAll: () => setParams({ package: undefined }),
        onOpen: (report: HubReport) => {
            startVisit()
            openPage(orgHref('reports/[id]', { id: report.id }))
        },
    }
}

export type ReportsHubModel = ReturnType<typeof useReportsHub>
