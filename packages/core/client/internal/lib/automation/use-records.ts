import { useCollectionByName } from '@ferrobase/client/react'
import { type Collection, eq, inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import type { PickerRecord } from '@tinycld/core/client/lib/automation/record-pickers'
import { logFailure } from '@tinycld/core/client/lib/errors'
import type { RelationMatch } from '@tinycld/core/shared/lib/automation/types'

// TypeScript cannot see the fields of a collection whose name is data
function useRows(target: string) {
    return useCollectionByName(target) as unknown as Collection<PickerRecord, string> | undefined
}

// The answer of the server has at most 1,000 rows in an order
const MAX_ROWS = 1000

/**
 * The records of a collection that the user can choose. The words of a search are looked up in the rows of the client,
 * because the filter of a live query has no search in a text.
 */
export function useRecordRows(target: string, orderBy: string, match: RelationMatch = {}) {
    const collection = useRows(target)
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['record-choices', target, orderBy, JSON.stringify(match)],
        query: q => {
            if (!collection) return null
            // In the query, and not over its rows: else other records fill the limit
            const matched = Object.entries(match).reduce(
                (found, [key, want]) => found.where(({ row }) => eq(row[key] as never, want)),
                q.from({ row: collection })
            )
            return matched.orderBy(({ row }) => row[orderBy] as string).limit(MAX_ROWS)
        },
    })
    const rows = (data ?? []) as PickerRecord[]
    return {
        rows,
        /** The name search finds nothing past these rows. */
        isCut: rows.length === MAX_ROWS,
        isReady,
        isError: isLoadingError || isCrashed,
        retry: () => {
            if (collection === undefined) return
            reloadQuery(collection, query).catch(error =>
                logFailure('automation.record-choices', error)
            )
        },
    }
}

/** The records with these ids that the user can read, by id, with the state of the query. */
export function useRecordsById(target: string, ids: readonly string[]) {
    const collection = useRows(target)
    // A filter takes at most 100 values, and the menu shows fewer rows
    const wanted = [...new Set(ids)].sort()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['record-within', target, wanted.join(' ')],
        query: q =>
            collection && wanted.length > 0
                ? q.from({ row: collection }).where(({ row }) => inArray(row.id, wanted))
                : null,
    })
    const byId = new Map(((data ?? []) as PickerRecord[]).map(row => [row.id, row]))
    return { byId, isReady, isError: isLoadingError || isCrashed }
}

/** True when another record that the user can read has the same value in `field`, such as a title. */
export function useHasNamesake(target: string, field: string, record: PickerRecord | undefined) {
    const collection = useRows(target)
    const value = record?.[field]
    const { data } = useLiveQuery({
        queryKey: ['record-namesake', target, field, String(value ?? '')],
        query: q =>
            collection && typeof value === 'string'
                ? q
                      .from({ row: collection })
                      .where(({ row }) => eq(row[field] as never, value))
                      .orderBy(({ row }) => row.id)
                      .limit(2)
                : null,
    })
    return (data?.length ?? 0) > 1
}

/** The record that a rule has, by its id: it can be past the rows of the list, or not one that the list offers. */
export function useChosenRecord(target: string, id: string) {
    const collection = useRows(target)
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['record-chosen', target, id],
        query: q =>
            collection && id !== ''
                ? q
                      .from({ row: collection })
                      .where(({ row }) => eq(row.id, id))
                      .findOne()
                : null,
    })
    return {
        record: data as PickerRecord | undefined,
        isReady,
        isError: isLoadingError || isCrashed,
    }
}
