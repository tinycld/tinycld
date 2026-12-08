import { rolesByReport, type ShareRole } from './access'
import { isHostedSource } from './report-hosts'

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

// The server refuses a source key that is not `<package>.<name>`, so the part
// before the dot is the package that owns the source.
const slugOfSourceKey = (key: string): string => key.split('.', 1)[0] ?? key

/** The package of a catalog source. Module-level, so useTermsOpen gets a stable reference. */
export const slugOfSource = (source: { key: string }) => slugOfSourceKey(source.key)

/**
 * The package of a hub row: the package whose source its report reads. The
 * server writes `source` from the spec (the insert omits it), so a report
 * inserted on this device and not saved yet has only its spec's source.
 */
export const slugOfHubRow = (row: {
    report: { source: string | undefined; spec: { source: string } }
}) => slugOfSourceKey(row.report.source || row.report.spec.source)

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
 * Whether a saved report may open, by the terms of the package that owns its
 * source. `wait` while the terms state of a package that declares terms is not
 * known yet; a package without terms never waits.
 */
export function reportTermsGate(input: {
    source: string
    blocked: ReadonlySet<string>
    isReady: boolean
    declaresTerms: (slug: string) => boolean
}): 'open' | 'wait' | 'closed' {
    const slug = slugOfSourceKey(input.source)
    if (!input.declaresTerms(slug)) return 'open'
    if (!input.isReady) return 'wait'
    return input.blocked.has(slug) ? 'closed' : 'open'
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
 * published), once each, by title. `prefix` is the package's source prefix
 * (`books.`): a report belongs to the package whose source it reads.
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
