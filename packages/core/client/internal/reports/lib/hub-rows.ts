import type { PackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { isHostedSource } from '@tinycld/core/client/reports/lib/report-hosts'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'
import { rolesByReport, type ShareRole } from './access'

// How the Reports hub turns its live queries into one list. The queries read rows
// under the reader's rules; these only merge, de-duplicate and order them.

interface HubRecord {
    id: string
    title: string
    source: string
    updated: string
}

function byNewestChange(a: HubRecord, b: HubRecord): number {
    return b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id)
}

function byTitle(a: HubRecord, b: HubRecord): number {
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
}

/** The package of a catalog source. */
export const slugOfSource = (source: { key: string }) => packageOfSource(source.key)

/**
 * The package of a hub row: the package whose source its report reads. The
 * server writes `source` from the spec (the insert omits it), so a report
 * inserted on this device and not saved yet has only its spec's source.
 */
export const slugOfHubRow = (row: {
    report: { source: string | undefined; spec: { source: string } }
}) => packageOfSource(row.report.source || row.report.spec.source)

/**
 * The hub rows whose source no package hosts. A hosted source's reports open in
 * the package, inside what its route scopes, so the hub leaves them out.
 */
export function withoutHosted<
    R extends { report: { source: string | undefined; spec: { source: string } } },
>(rows: readonly R[]): R[] {
    return rows.filter(row => !isHostedSource(row.report.source || row.report.spec.source))
}

/**
 * Whether a saved report may open, by the gate of the package that owns its source: a report of a package that is hidden
 * or waits for its terms reads its data, so it does not open.
 */
export function reportTermsGate(gate: PackageGate): 'open' | 'wait' | 'closed' {
    if (gate === 'loading') return 'wait'
    return gate === 'open' ? 'open' : 'closed'
}

/**
 * What `/reports/new?source=<key>` shows. A source of a closed package reads
 * as unknown, as the hub leaves it out of New report.
 */
export function newReportStep(input: {
    isCatalogReady: boolean
    hasSource: boolean
    terms: 'open' | 'wait' | 'closed'
}): 'catalog' | 'wait' | 'unknown-source' | 'build' {
    if (!input.isCatalogReady) return 'catalog'
    if (input.terms === 'wait') return 'wait'
    if (!input.hasSource || input.terms === 'closed') return 'unknown-source'
    return 'build'
}

const uniqueById = <R extends HubRecord>(reports: readonly R[]): R[] => [
    ...new Map(reports.map(report => [report.id, report])).values(),
]

/**
 * The reports shared with the reader, from their share rows: one row each, newest
 * change first, with every role they hold on it (a report can reach a reader through
 * a direct and a group share). A share whose report the store has not filed (or the
 * reader can no longer read) has no report and is left out.
 */
export function sharedReports<R extends HubRecord>(
    rows: readonly { role: ShareRole; report: R | undefined }[]
): { reports: R[]; roles: Map<string, ShareRole[]> } {
    const shared = rows.flatMap(row => (row.report ? [{ report: row.report, role: row.role }] : []))
    const roles = rolesByReport(shared.map(row => ({ report: row.report.id, role: row.role })))
    const reports = uniqueById(shared.map(row => row.report)).sort(byNewestChange)
    return { reports, roles }
}

/**
 * Every report of one package the reader can open (their own, shared with them,
 * published), once each, by title. `prefix` is the package's source prefix, its name
 * and a dot: a report belongs to the package whose source it reads.
 */
export function packageReports<R extends HubRecord>(input: {
    prefix: string
    mine: readonly R[]
    shared: readonly R[]
    published: readonly R[]
}): R[] {
    const all = [...input.mine, ...input.shared, ...input.published]
    return uniqueById(all.filter(report => report.source.startsWith(input.prefix))).sort(byTitle)
}
