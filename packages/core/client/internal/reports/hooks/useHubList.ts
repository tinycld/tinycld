import { ferrobaseAggregate } from '@ferrobase/client'
import { and, eq, gte, inList, lt, ne, or, type RowRefs } from '@ferrobase/client/schema'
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
    /** Reports of other users that a share names. */
    | { kind: 'shared'; userId: string; ids: readonly string[] }

/** The most values that `inList` takes. */
const MOST_VALUES = 100

export function partsOf<T>(values: readonly T[], size = MOST_VALUES): T[][] {
    const parts: T[][] = []
    for (let start = 0; start < values.length; start += size) {
        parts.push(values.slice(start, start + size))
    }
    return parts
}

type ReportRefs = RowRefs<typeof schema.reports>

function whereOf(filter: HubFilter) {
    return (report: ReportRefs) => {
        if (filter.kind === 'mine') return eq(report.owner, filter.userId)
        if (filter.kind === 'published') return eq(report.published, true)
        // A source is `<package>.<name>`, and `/` is the character after `.`
        if (filter.kind === 'package') {
            return and(gte(report.source, `${filter.name}.`), lt(report.source, `${filter.name}/`))
        }
        const [first = [], ...rest] = partsOf(filter.ids)
        const isNamed = rest.reduce(
            (condition, ids) => or(condition, inList(report.id, ids)),
            inList(report.id, first)
        )
        return and(ne(report.owner, filter.userId), isNamed)
    }
}

// The server counts the values of a json field too. The types of the client refuse one.
const BROKEN = 'broken' as 'title'

/**
 * The fields of the list, with no definition: one can have 128 KiB. A group is one report, so each `max` is the value of
 * that report. The server takes 8 measures, 1,000 reports and 1 MiB in one answer.
 */
function listOf({ connection, closed }: Db, filter: HubFilter) {
    const reports = createCollection({
        ...ferrobaseAggregate({
            connection,
            package: 'core',
            collection: schema.reports,
            where: whereOf(filter),
            groupBy: ['id'],
            measures: [
                { fn: 'max', field: 'title', as: 'title' },
                { fn: 'max', field: 'description', as: 'description' },
                { fn: 'max', field: 'source', as: 'source' },
                { fn: 'max', field: 'owner', as: 'owner' },
                { fn: 'max', field: 'published', as: 'published' },
                { fn: 'max', field: 'updated', as: 'updated' },
                { fn: 'max', field: 'shipped_key', as: 'shipped_key' },
                // 1 for a report with the mark
                { fn: 'count', field: BROKEN, as: 'broken' },
            ],
        }),
        // A connection has at most 16 aggregates, so one that no screen reads ends soon
        gcTime: 2_000,
    })
    closed.addEventListener('abort', () => void reports.cleanup({ dependents: true }))
    return reports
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

/** The reports of a filter, live. With `null` there is nothing to list. */
export function useHubList(filter: HubFilter | null) {
    const db = useDb()
    if (db === null) throw new Error('The reports need a DataProvider above them')
    const key = filter === null ? '' : JSON.stringify(filter)
    // Built again only for another filter: `key` is the whole of `filter`
    const list = useMemo(
        () => (key === '' ? null : sharedList(db, key, JSON.parse(key) as HubFilter)),
        [db, key]
    )
    const query = useLiveQuery({
        queryKey: ['reports.hub.list', key],
        query: q => (list === null ? null : q.from({ report: list })),
    })
    // An aggregate that ends later keeps its old rows, and only its health says it
    const onHealth = useCallback(
        (onChange: () => void) => list?.on('health:change', onChange) ?? (() => {}),
        [list]
    )
    const hasErrors = () => list?.health.hasErrors === true
    const hasEnded = useSyncExternalStore(onHealth, hasErrors, hasErrors)
    const { data } = query
    const reports = useMemo(
        () =>
            data?.map(
                (row): HubReport => ({
                    id: row.id,
                    title: row.title ?? '',
                    description: row.description ?? '',
                    source: row.source ?? '',
                    owner: row.owner ?? '',
                    published: row.published === true,
                    updated: row.updated ?? 0,
                    shippedKey: row.shipped_key,
                    isBroken: row.broken > 0,
                })
            ) ?? NO_REPORTS,
        [data]
    )
    const retry = async () => {
        if (list === null) return
        // Only a new start ends an error of an aggregate
        await list.cleanup({ dependents: true })
        await reloadQuery(list, query.collection)
    }
    return {
        reports,
        isError: query.isLoadingError || query.isCrashed || hasEnded,
        isReady: list === null || query.isReady,
        retry,
    }
}
