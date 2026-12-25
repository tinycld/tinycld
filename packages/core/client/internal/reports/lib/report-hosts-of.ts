import type {
    ReportHostContribution,
    ReportQuery,
} from '@tinycld/core/client/reports/lib/report-hosts'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'

/** The entry of `core.reportHost` of one package: only its package is known before its load. */
export type HostEntry =
    | { status: 'pending' }
    | { status: 'failed' }
    | { status: 'ready'; host: ReportHostContribution }

/** What core knows about one source. `path` is the route of the package that draws it, or null for core's own. */
export type SourceHost =
    | { status: 'pending' }
    | { status: 'failed' }
    | { status: 'ready'; query: ReportQuery | undefined; path: string | null }

const FAILED = { status: 'failed' } as const
const NO_HOST = { status: 'ready', query: undefined, path: null } as const

const nonEmpty = (query: ReportQuery | undefined) =>
    query && Object.keys(query).length > 0 ? query : undefined

/**
 * The entries of the packages with one, as core asks them. A package with no entry never waits. A function of a package
 * runs in a render, so a throw is a failed entry, and `onThrow` tells it.
 */
export function reportHostsOf(
    entries: ReadonlyMap<string, HostEntry>,
    onThrow: (packageName: string, error: unknown) => void
) {
    const told = new Set<string>()
    const tell = (packageName: string, error: unknown) => {
        if (!told.has(packageName)) onThrow(packageName, error)
        told.add(packageName)
    }
    /** The path is that of the report, or of a new report with no `reportId`. */
    const sourceHost = (sourceKey: string | undefined, reportId?: string): SourceHost => {
        if (!sourceKey) return NO_HOST
        const packageName = packageOfSource(sourceKey)
        const entry = entries.get(packageName)
        if (!entry) return NO_HOST
        if (entry.status !== 'ready') return entry
        try {
            const { routes, query } = entry.host
            const pathOf = () => {
                if (!routes || !(routes.hosts?.(sourceKey) ?? true)) return null
                return reportId === undefined
                    ? routes.newReport(sourceKey)
                    : routes.report(reportId)
            }
            return { status: 'ready', query: nonEmpty(query?.(sourceKey)), path: pathOf() }
        } catch (error) {
            tell(packageName, error)
            return FAILED
        }
    }
    return {
        sourceHost,
        /** False while the entry is not there: core then lists the reports of the source. */
        isHosted(sourceKey: string): boolean {
            const host = sourceHost(sourceKey)
            return host.status === 'ready' && host.path !== null
        },
        /** The target as the package wants it, or null while core cannot know it. */
        openTargetOf(path: string): string | null {
            const packageName = path.split(/[/?#]/)[0] ?? ''
            const entry = entries.get(packageName)
            if (!entry) return path
            if (entry.status !== 'ready') return null
            try {
                return entry.host.openTarget?.(path) ?? path
            } catch (error) {
                tell(packageName, error)
                return null
            }
        },
    }
}

/** A call of a report has the query of its source. The body is returned as is with none, so its cache key stays. */
export function withHostQuery<T extends object>(
    body: T,
    host: SourceHost
): T & { query?: ReportQuery } {
    return host.status === 'ready' && host.query ? { ...body, query: host.query } : body
}
