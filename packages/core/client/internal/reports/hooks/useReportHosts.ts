import { type SlotEntry, slot } from 'ferrobase:packages'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import type { ReportHostContribution } from '@tinycld/core/client/reports/lib/report-hosts'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'
import { useCallback, useMemo } from 'react'
import { type HostEntry, reportHostsOf } from '../lib/report-hosts-of'

type Entry = SlotEntry<ReportHostContribution>

const CONTEXT = 'reports.report-host'
const QUERY_KEY = ['reports', 'host'] as const

/** How long a report waits for the entry of its package. */
export const REPORT_HOST_LOAD_MS = 10_000

const isAbsentOrFunction = (value: unknown) => value === undefined || typeof value === 'function'

const areRoutes = (routes: unknown) =>
    routes === undefined ||
    (isRecord(routes) &&
        typeof routes.report === 'function' &&
        typeof routes.newReport === 'function' &&
        isAbsentOrFunction(routes.hosts))

/** The type check of a package can be skipped, so the value can have any form. */
function checked(value: unknown): ReportHostContribution {
    if (!isRecord(value)) throw new Error('The default export of the entry is no object')
    const { routes, query, openTarget } = value
    if (!areRoutes(routes) || !isAbsentOrFunction(query) || !isAbsentOrFunction(openTarget)) {
        throw new Error('A part of the entry has a wrong form')
    }
    return value as ReportHostContribution
}

const onThrow = (packageName: string, error: unknown) =>
    log.error(CONTEXT, error, { package: packageName })

export async function loadReportHost(entry: Entry): Promise<ReportHostContribution> {
    try {
        const atLimit = () => new Error('The file of the entry did not come in time')
        const module = await inTime(entry.load(), REPORT_HOST_LOAD_MS, atLimit)
        return checked(module.default)
    } catch (error) {
        onThrow(entry.package, error)
        throw error
    }
}

const queryOf = (entry: Entry) => ({
    queryKey: [...QUERY_KEY, entry.package],
    queryFn: () => loadReportHost(entry),
    // A file of the build does not change
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    // A failed one loads again on Try again and when the network comes back. A mount that loaded it again would take the
    // error away from the screen that shows it
    retryOnMount: false,
    refetchOnReconnect: true,
    refetchOnWindowFocus: false,
    // The entries are a part of the app: no server answers this
    networkMode: 'always' as const,
})

interface EntryResult {
    data: ReportHostContribution | undefined
    isError: boolean
}

function entryOf({ data, isError }: EntryResult): HostEntry {
    if (data) return { status: 'ready', host: data }
    return isError ? { status: 'failed' } : { status: 'pending' }
}

/**
 * What the packages tell core about their reports. A report waits only for the entry of the package of its source, so ask
 * `sourceHost` before a screen or a call of it: without the entry, a report would show on core's route, or run without the
 * query of its package. A closed package keeps its entry, as for each slot of data.
 */
export function useReportHosts() {
    const entries = useMemo(() => slot('core.reportHost'), [])
    const queries = useMemo(() => entries.map(queryOf), [entries])
    const combine = useCallback(
        (results: EntryResult[]) =>
            reportHostsOf(
                new Map(results.map((result, i) => [entries[i]?.package ?? '', entryOf(result)])),
                onThrow
            ),
        [entries]
    )
    const hosts = useQueries({ queries, combine })
    const client = useQueryClient()
    const retry = useCallback(
        (sourceKey: string | undefined) => {
            if (!sourceKey) return
            const queryKey = [...QUERY_KEY, packageOfSource(sourceKey)]
            // A second press waits for the load of the first one
            void client.refetchQueries({ queryKey }, { cancelRefetch: false })
        },
        [client]
    )
    return useMemo(() => ({ ...hosts, retry }), [hosts, retry])
}

export type ReportHosts = ReturnType<typeof useReportHosts>
