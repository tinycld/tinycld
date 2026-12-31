import { ferrobaseAggregate } from '@ferrobase/client'
import { and, eq, gte, lt, ne, type RowRefs } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import schema from '@tinycld/core/schema'
import { useCallback, useMemo, useSyncExternalStore } from 'react'

/** Which reports to list. The read rule of the collection applies to each. */
export type HubFilter =
    | { kind: 'mine'; userId: string }
    | { kind: 'published' }
    | { kind: 'package'; name: string }
    /**
     * Each report of another user that the reader can open. The caller keeps those that a share names: a filter that
     * names them would grow with the shares, and the server takes 256 nodes.
     */
    | { kind: 'shared'; userId: string }

type ReportRefs = RowRefs<typeof schema.reports>

function whereOf(filter: HubFilter, report: ReportRefs) {
    if (filter.kind === 'mine') return eq(report.owner, filter.userId)
    if (filter.kind === 'published') return eq(report.published, true)
    // A source is `<package>.<name>`, and `/` is the character after `.`
    if (filter.kind === 'package') {
        return and(gte(report.source, `${filter.name}.`), lt(report.source, `${filter.name}/`))
    }
    return ne(report.owner, filter.userId)
}

// The server counts the values of a json field too. The types of the client refuse one.
const BROKEN = 'broken' as 'title'

// A connection has at most 16 aggregates, so one that no screen reads ends soon
const GC_MS = 2_000

/**
 * The fields of the list, with no definition: one can have 128 KiB. A group is one report, so each `max` is the value of
 * that report. The server takes 8 measures, 1,000 reports and 1 MiB in one answer.
 */
function reportsOf({ connection }: Db, filter: HubFilter) {
    return createCollection({
        ...ferrobaseAggregate({
            connection,
            package: 'core',
            collection: schema.reports,
            where: report => whereOf(filter, report),
            groupBy: ['id'],
            measures: [
                { fn: 'max', field: 'title', as: 'title' },
                { fn: 'max', field: 'source', as: 'source' },
                { fn: 'max', field: 'owner', as: 'owner' },
                { fn: 'max', field: 'published', as: 'published' },
                { fn: 'max', field: 'updated', as: 'updated' },
                { fn: 'max', field: 'shipped_key', as: 'shipped_key' },
                // 1 for a report with the mark
                { fn: 'count', field: BROKEN, as: 'broken' },
            ],
        }),
        gcTime: GC_MS,
    })
}

/**
 * The descriptions, apart from the list: one has up to 2,000 characters, so some hundred of them pass the size of one
 * answer. The list then shows without them.
 */
function descriptionsOf({ connection }: Db, filter: HubFilter) {
    return createCollection({
        ...ferrobaseAggregate({
            connection,
            package: 'core',
            collection: schema.reports,
            where: report => and(whereOf(filter, report), ne(report.description, '')),
            groupBy: ['id'],
            measures: [{ fn: 'max', field: 'description', as: 'description' }],
        }),
        gcTime: GC_MS,
    })
}

function listOf(db: Db, filter: HubFilter) {
    const reports = reportsOf(db, filter)
    const descriptions = descriptionsOf(db, filter)
    db.closed.addEventListener('abort', () => {
        void reports.cleanup({ dependents: true })
        void descriptions.cleanup({ dependents: true })
    })
    return { reports, descriptions }
}

type List = ReturnType<typeof listOf>

const lists = new WeakMap<Db, Map<string, List>>()

/** One for each filter, also for two screens. */
function sharedList(db: Db, key: string, filter: HubFilter): List {
    const ofDb = lists.get(db) ?? new Map<string, List>()
    lists.set(db, ofDb)
    const known = ofDb.get(key)
    if (known !== undefined) return known
    const made = listOf(db, filter)
    ofDb.set(key, made)
    return made
}

/** An aggregate that ends later keeps its old rows, and only its health says it. */
function useHasEnded({ reports, descriptions }: List) {
    const onHealth = useCallback(
        (onChange: () => void) => {
            const stops = [reports, descriptions].map(list => list.on('health:change', onChange))
            return () => {
                for (const stop of stops) stop()
            }
        },
        [reports, descriptions]
    )
    const hasReportsEnded = () => reports.health.hasErrors === true
    const hasDescriptionsEnded = () => descriptions.health.hasErrors === true
    return {
        reports: useSyncExternalStore(onHealth, hasReportsEnded, hasReportsEnded),
        descriptions: useSyncExternalStore(onHealth, hasDescriptionsEnded, hasDescriptionsEnded),
    }
}

/** A report as the hub lists it. */
export interface HubReport {
    id: string
    title: string
    description: string
    source: string
    owner: string
    published: boolean
    updated: number
    shippedKey: string | null
    isBroken: boolean
}

const NO_REPORTS: HubReport[] = []

/** The reports of a filter, live. */
export function useHubList(filter: HubFilter) {
    const db = useDb()
    if (db === null) throw new Error('The reports need a DataProvider above them')
    const key = JSON.stringify(filter)
    // Built again only for another filter: `key` is the whole of `filter`
    const list = useMemo(() => sharedList(db, key, JSON.parse(key) as HubFilter), [db, key])
    const query = useLiveQuery({
        queryKey: ['reports.hub.list', key],
        query: q => q.from({ report: list.reports }),
    })
    const described = useLiveQuery({
        queryKey: ['reports.hub.descriptions', key],
        query: q => q.from({ report: list.descriptions }),
    })
    const hasEnded = useHasEnded(list)
    const { data } = query
    const descriptionRows = hasEnded.descriptions ? undefined : described.data
    const reports = useMemo(() => {
        const descriptions = new Map(descriptionRows?.map(row => [row.id, row.description]))
        return (
            data?.map(
                (row): HubReport => ({
                    id: row.id,
                    title: row.title ?? '',
                    description: descriptions.get(row.id) ?? '',
                    source: row.source ?? '',
                    owner: row.owner ?? '',
                    published: row.published === true,
                    updated: row.updated ?? 0,
                    shippedKey: row.shipped_key,
                    isBroken: row.broken > 0,
                })
            ) ?? NO_REPORTS
        )
    }, [data, descriptionRows])
    const retry = async () => {
        // Only a new start ends an error of an aggregate
        await list.reports.cleanup({ dependents: true })
        await list.descriptions.cleanup({ dependents: true })
        await Promise.all([
            reloadQuery(list.reports, query.collection),
            reloadQuery(list.descriptions, described.collection),
        ])
    }
    return {
        reports,
        isError: query.isLoadingError || query.isCrashed || hasEnded.reports,
        isReady: query.isReady,
        retry,
    }
}
