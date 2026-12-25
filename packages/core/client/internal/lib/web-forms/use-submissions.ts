// The submissions of a web form. One row has up to 900 KB of answers, so no live query has the rows of the list: a
// function of the server gives the start of their texts in pages, a live count says when the pages are old, and only the
// open submission is a row of the store.
import { type Connection, ferrobaseAggregate } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { eq as isEqual } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import { useInfiniteQuery } from '@tanstack/react-query'
import { createPageReader } from '@tinycld/core/client/internal/lib/page-reader'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import schema from '@tinycld/core/schema'
import { useFocusEffect } from 'one'
import { useCallback, useEffect, useRef, useState } from 'react'

type Page = Rpc['core.formSubmissions']['result']
export type SubmissionSummary = Page['submissions'][number]

const ON_PAGE = 50

/** One row: how many there are, and the time of the newest. It changes with each new and each deleted one. */
function countOf({ connection, closed }: Db, formId: string) {
    const counts = createCollection(
        ferrobaseAggregate({
            connection,
            package: 'core',
            collection: schema.form_submissions,
            where: submission => isEqual(submission.form, formId),
            measures: [
                { fn: 'count', as: 'count' },
                { fn: 'max', field: 'created', as: 'newest' },
            ],
        })
    )
    closed.addEventListener('abort', () => void counts.cleanup({ dependents: true }))
    return counts
}

const counts = new WeakMap<Db, Map<string, ReturnType<typeof countOf>>>()

/** One for each form: a connection has at most 16 aggregates. */
function sharedCount(db: Db, formId: string) {
    const ofDb = counts.get(db) ?? new Map<string, ReturnType<typeof countOf>>()
    counts.set(db, ofDb)
    const known = ofDb.get(formId)
    // An aggregate that ended does not start again
    if (known !== undefined && !known.health.hasErrors) return known
    const made = countOf(db, formId)
    ofDb.set(formId, made)
    return made
}

/**
 * `list` is a text that changes when the list of the form does. `isKnown` is true when the server has counted, and also
 * when the count fails: then the list is read with no live changes.
 */
function useListState(formId: string) {
    const db = useDb()
    if (db === null) throw new Error('The submissions need a DataProvider above them')
    // Only at the mount: in each render, a count that always fails would start again without end
    const [count] = useState(() => sharedCount(db, formId))
    const { data, status } = useLiveQuery({
        queryKey: ['submission-count', formId],
        query: q => q.from({ c: count }).findOne(),
    })
    return {
        list: data && `${data.count} ${data.newest}`,
        isKnown: data !== undefined || status === 'error',
    }
}

/** One more try: then the screen says it, and the user has a button for the next one. */
const shouldTryAgain = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

/** The submissions of a form, the newest first, 50 more with each `loadMore`. */
export function useSubmissionPages(formId: string, textKeys: string[]) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const db = useDb()
    const { list, isKnown } = useListState(formId)
    const query = useInfiniteQuery({
        // Without the text keys: with a key of its own, a change of the form would empty the list until the next read
        queryKey: ['core', 'form-submissions', db?.userId, formId],
        queryFn: ({ pageParam, signal }) => {
            // Ends the read of the other pages when the screen closes
            signal.throwIfAborted()
            const after = pageParam && { after: pageParam }
            const args = { form: formId, textKeys, limit: ON_PAGE, ...after }
            return connection.call('core.formSubmissions', args)
        },
        initialPageParam: null as Page['next'],
        getNextPageParam: ({ next }) => next,
        retry: shouldTryAgain,
        // React Query starts no read by itself: only the reader does, one read at a time
        enabled: false,
    })
    const { data, error, hasNextPage, fetchNextPage, refetch } = query

    // What the pages were asked for. A change of the list or of the fields makes them old
    const wanted = isKnown ? `${list} ${textKeys.join(' ')}` : undefined
    const reader = useRef<ReturnType<typeof createPageReader>>(undefined)
    const asked = useRef<string>(undefined)
    useEffect(() => {
        if (db === null) return
        const made = createPageReader({
            all: () => refetch(),
            next: () => fetchNextPage(),
            closed: db.closed,
        })
        reader.current = made
        asked.current = undefined
        return () => made.close()
    }, [db, refetch, fetchNextPage])
    // The first read waits for the count: a submission that comes after the read then changes it, and none is missed
    useEffect(() => {
        if (wanted === undefined || asked.current === wanted) return
        if (asked.current === undefined) void reader.current?.readAll()
        else reader.current?.signal()
        asked.current = wanted
    }, [wanted])
    // A screen that comes back reads again. The focus of the mount is not one
    const hasFocused = useRef(false)
    useFocusEffect(
        useCallback(() => {
            if (hasFocused.current) reader.current?.signal()
            hasFocused.current = true
        }, [])
    )

    return {
        submissions: data?.pages.flatMap(page => page.submissions) ?? [],
        isLoaded: data !== undefined,
        isLoading: query.isFetching,
        isError: error !== null,
        hasMore: hasNextPage,
        loadMore: () => void reader.current?.readNext(),
        retry: () => void reader.current?.readAll(),
    }
}

/** The whole row of the open submission, live. */
export function useSubmission(id: string) {
    return useRecord(usePackage('core').collection(schema.form_submissions), id)
}

export function useSubmissionFiles(submissionId: string) {
    const files = usePackage('core').collection(schema.form_submission_files)
    const { data, isLoading } = useLiveQuery({
        queryKey: ['submission-files', submissionId],
        query: q => q.from({ f: files }).where(({ f }) => eq(f.submission, submissionId)),
    })
    return { files: data ?? [], isLoading }
}

export function useDeleteSubmission() {
    const submissions = usePackage('core').collection(schema.form_submissions)
    return useMutation({
        mutationFn: function* (id: string) {
            yield submissions.delete(id)
        },
    })
}
