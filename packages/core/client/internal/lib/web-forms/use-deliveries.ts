// The delivery state of submissions. The rows of the runs are too large for a live query, so a function of the server
// gives short values, and one live count of the runs says when they are old.
import { type Connection, ferrobaseAggregate } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { eq as isEqual } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { versionOf, waitBefore } from '@tinycld/core/client/internal/lib/web-forms/delivery-status'
import { useDestinations } from '@tinycld/core/client/internal/lib/web-forms/use-destinations'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import schema from '@tinycld/core/schema'
import type { DeliveryRun } from '@tinycld/core/shared/internal/lib/web-forms/delivery-run'
import { useRef, useState } from 'react'

/** The most submissions of one call of the function. */
const IN_ONE_CALL = 200

/** One row for each rule. A new run, a run that ends and a run that is deleted each change its row. */
function stampOf({ connection, closed }: Db) {
    const stamps = createCollection(
        ferrobaseAggregate({
            connection,
            package: 'core',
            collection: schema.rule_runs,
            where: run => isEqual(run.collection, 'core/form_submissions'),
            groupBy: ['rule'],
            measures: [
                { fn: 'count', as: 'count' },
                { fn: 'max', field: 'fired_at', as: 'fired' },
                { fn: 'max', field: 'finished_at', as: 'finished' },
            ],
        })
    )
    closed.addEventListener('abort', () => void stamps.cleanup({ dependents: true }))
    return stamps
}

const stamps = new WeakMap<Db, ReturnType<typeof stampOf>>()

/** One for the app: a connection has at most 16 aggregates. */
function sharedStamp(db: Db) {
    const known = stamps.get(db)
    // An aggregate that ended does not start again
    if (known !== undefined && !known.health.hasErrors) return known
    const made = stampOf(db)
    stamps.set(db, made)
    return made
}

/** One more try: the list of the submissions stays usable with no delivery state. */
const shouldTryAgain = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

/** A change that comes in this time replaces the call, which ends here. */
const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        if (ms === 0) return resolve()
        const timer = setTimeout(resolve, ms)
        signal.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(signal.reason)
        })
    })

interface Asked {
    formId: string
    submissionIds: string[]
    /** With the results and the error of each run. */
    detail?: boolean
}

export function useDeliveries({ formId, submissionIds, detail = false }: Asked) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const db = useDb()
    if (db === null) throw new Error('The delivery state needs a DataProvider above it')
    // Only at the mount: in each render, one that always fails would start again without end
    const [stamp] = useState(() => sharedStamp(db))
    const {
        data: counts,
        isReady,
        status,
    } = useLiveQuery({
        queryKey: ['delivery-stamp'],
        query: q => q.from({ s: stamp }),
    })
    // The count is of all forms, and only a run of a destination of this form is a reason to call again
    const destinations = useDestinations(formId)
    const ruleIds = destinations.shown.map(rule => rule.id)
    const isCounted = isReady && destinations.isReady
    const version = isCounted ? versionOf(counts ?? [], ruleIds) : undefined
    const lastStart = useRef(0)
    const query = useQuery({
        queryKey: ['core', 'form-deliveries', db.userId, formId, detail, submissionIds, version],
        queryFn: async ({ signal }) => {
            await pause(waitBefore(lastStart.current, Date.now()), signal)
            lastStart.current = Date.now()
            const runs: DeliveryRun[] = []
            for (let from = 0; from < submissionIds.length; from += IN_ONE_CALL) {
                signal.throwIfAborted()
                const submissions = submissionIds.slice(from, from + IN_ONE_CALL)
                const args = { form: formId, submissions, detail }
                const part = await connection.call('core.formDeliveries', args)
                runs.push(...part.runs)
            }
            return runs
        },
        // The first call waits for the count: a run that ends after the call then changes it, and none is missed
        enabled:
            submissionIds.length > 0 &&
            (version !== undefined || status === 'error' || destinations.isError),
        // Else the state of each row goes away for the time of the next call
        placeholderData: keepPreviousData,
        retry: shouldTryAgain,
    })
    return {
        runs: query.data,
        isError: query.isError,
        retry: () => void query.refetch(),
    }
}
