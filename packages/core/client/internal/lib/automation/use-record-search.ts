import { schemas } from 'ferrobase:packages/schemas'
import { FerrobaseError, ferrobaseSearch } from '@ferrobase/client'
import { and, eq, type FilterExpr } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import {
    MAX_CHOICES,
    MIN_SEARCHED,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import type { PickerRecord, RecordPicker } from '@tinycld/core/client/lib/automation/record-pickers'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import type { RelationMatch } from '@tinycld/core/shared/lib/automation/types'
import { useState } from 'react'

/** The server gives a connection 8 live searches, so the one of a closed menu must end soon. */
const SEARCH_GC_MS = 100

type SearchOptions = Parameters<typeof ferrobaseSearch>[0]
type Connection = SearchOptions['connection']

const filterOf = (match: RelationMatch) => (row: Record<string, unknown>) =>
    and(
        ...Object.entries(match).map(
            ([key, want]): FilterExpr => eq(row[key] as never, want as never)
        )
    )

/** The records that the server finds for a text, or null when the picker names no search. */
function searchOf(
    connection: Connection,
    target: string,
    { search, orderBy }: RecordPicker,
    match: RelationMatch
) {
    if (search === undefined) return null
    const [pkg = '', name = ''] = target.split('/')
    // The names of the fields are data here, so TypeScript cannot check them against the collection
    const options = {
        connection,
        package: pkg,
        // The check of the picker saw that it has the index
        collection: schemas[pkg]?.collections[name],
        text: '',
        prefix: true,
        fields: [search],
        ...(Object.keys(match).length > 0 && { where: filterOf(match) }),
        orderBy: [{ field: orderBy, direction: 'asc' }],
        // One more, to know that there are more
        limit: MAX_CHOICES + 1,
    } as unknown as SearchOptions
    return createCollection({ ...ferrobaseSearch(options), gcTime: SEARCH_GC_MS })
}

/** The search on the server for the typed text, by the rights of the person who looks. */
export function useRecordSearch(target: string, picker: RecordPicker, match: RelationMatch = {}) {
    const db = useDb()
    // One search for the life of the open menu: each text replaces the rows of the one before
    const [source] = useState(() =>
        db === null ? null : searchOf(db.connection, target, picker, match)
    )
    const [term, setTerm] = useState('')
    // The answer for a text: the code of a refusal, or null
    const [settled, setSettled] = useState<{ term: string; code: string | null } | null>(null)
    const { data } = useLiveQuery({
        queryKey: ['record-search', source?.id ?? target],
        query: q => (source ? q.from({ row: source }) : null),
    })
    const isActive = source !== null && term.trim().length >= MIN_SEARCHED

    const ask = (text: string) => {
        if (source === null || text.trim().length < MIN_SEARCHED) return
        setSettled(null)
        source.utils.search(text).then(
            () => setSettled({ term: text, code: null }),
            error => {
                logFailure('automation.record-search', error)
                const code = error instanceof FerrobaseError ? error.code : 'unknown'
                setSettled({ term: text, code })
            }
        )
    }
    const isSettled = settled?.term === term
    const refusal = isSettled ? settled.code : null
    // A refused text, or a search that passes its limit later, when its rows change
    const isTooWide = refusal === 'too_many_rows' || source?.health.error?.code === 'too_many_rows'
    return {
        term,
        type: (text: string) => {
            setTerm(text)
            ask(text)
        },
        retry: () => ask(term),
        /** The typed text is on the server, so the rows are those that it found. */
        isActive,
        // A refused text keeps the rows of the one before, which are no answer to it
        rows: (refusal === null ? (data ?? []) : []) as unknown as PickerRecord[],
        isReady: isSettled,
        /** The text finds more than the server looks at. */
        isTooWide,
        isError: refusal !== null && !isTooWide,
    }
}
