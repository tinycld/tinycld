import { type SlotEntry, slot } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import type { ReportHostContribution } from '@tinycld/core/client/reports/lib/report-hosts'
import { type ReportHosts, reportHostsOf } from '../lib/report-hosts-of'

type Entry = SlotEntry<ReportHostContribution>

const isAbsentOrFunction = (value: unknown) => value === undefined || typeof value === 'function'

/** The type check of a package can be skipped, so the value can have any form. */
function checked(value: unknown): ReportHostContribution {
    if (!isRecord(value)) throw new Error('The default export of the entry is no object')
    const { sourcePrefix, routes, query, openTargets } = value as unknown as ReportHostContribution
    if (typeof sourcePrefix !== 'string' || sourcePrefix === '') {
        throw new Error('The `sourcePrefix` of the entry is no text')
    }
    const hasRoutes =
        routes === undefined ||
        (typeof routes?.report === 'function' && typeof routes.newReport === 'function')
    const hasTargets =
        openTargets === undefined ||
        (typeof openTargets?.prefix === 'string' && typeof openTargets.rewrite === 'function')
    if (!hasRoutes || !isAbsentOrFunction(query) || !hasTargets) {
        throw new Error('A part of the entry has a wrong form')
    }
    return { sourcePrefix, routes, query, openTargets }
}

/** Null for an entry that fails, so it stops no other package. */
export async function loadReportHost(entry: Entry): Promise<ReportHostContribution | null> {
    try {
        return checked((await entry.load()).default)
    } catch (error) {
        log.error('reports.report-host', error, { package: entry.package })
        return null
    }
}

const queryOf = (entry: Entry) => ({
    queryKey: ['reports', 'host', entry.package, entry.order],
    queryFn: () => loadReportHost(entry),
    // A file of the build does not change. One that failed is tried again by a later screen, with no pending state
    staleTime: ({ state }: { state: { data?: ReportHostContribution | null } }) =>
        state.data ? Number.POSITIVE_INFINITY : 0,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    // The entries are a part of the app: no server answers this
    networkMode: 'always' as const,
})

function hostsOf(results: { data: ReportHostContribution | null | undefined }[]) {
    if (results.some(({ data }) => data === undefined)) return null
    return reportHostsOf(results.flatMap(({ data }) => (data ? [data] : [])))
}

/**
 * What the packages tell core about their reports, or null until their entries are there. A screen or a call of a report
 * waits for it: without it, a report would show on core's route, or run without the query of its package. A closed
 * package keeps its entry, as for each slot of data.
 */
export function useReportHosts(): ReportHosts | null {
    return useQueries({ queries: slot('core.reportHost').map(queryOf), combine: hostsOf })
}
