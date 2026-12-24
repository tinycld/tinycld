import { ferrobaseAggregate } from '@ferrobase/client'
import { and, isNull, not } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import schema from '@tinycld/core/schema'
import { useMemo, useState } from 'react'

export type RunState = 'running' | 'failed' | 'matched' | 'unmatched'

export interface LastRun {
    state: RunState
    firedAt: number
}

/** The state of one run. A run with an error can have no end: the error is then the end. */
export function stateOfRun(run: {
    error: string | null
    finished_at: number | null
    matched: boolean | null
}): RunState {
    if (run.error !== null) return 'failed'
    if (run.finished_at === null) return 'running'
    return run.matched ? 'matched' : 'unmatched'
}

/** The newest time of one state of a rule. */
interface Newest {
    rule: string
    at: number | null
    state: RunState
}

/** One change can start a rule for many records at the same time. Of those, the first of these shows. */
const URGENCY: readonly RunState[] = ['failed', 'running', 'matched', 'unmatched']

export function newestOfEach(rows: readonly Newest[]): Map<string, LastRun> {
    const last = new Map<string, LastRun>()
    const byUrgency = [...rows].sort((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state))
    for (const { rule, at, state } of byUrgency) {
        if (at === null || at <= (last.get(rule)?.firedAt ?? 0)) continue
        last.set(rule, { state, firedAt: at })
    }
    return last
}

/**
 * The server keeps 200 runs of each rule, so the rows themselves are too many for the list of rules, and a query for each
 * rule is a subscription for each rule. These three are for all rules: a connection has at most 16 aggregates.
 */
function aggregatesOf({ connection, closed }: Db) {
    const shared = {
        connection,
        package: 'core',
        collection: schema.rule_runs,
        measures: [{ fn: 'max', field: 'fired_at', as: 'at' }],
    } as const
    const ended = createCollection(
        ferrobaseAggregate({
            ...shared,
            groupBy: ['rule', 'matched'],
            where: run => and(isNull(run.error), not(isNull(run.finished_at))),
        })
    )
    const running = createCollection(
        ferrobaseAggregate({
            ...shared,
            groupBy: ['rule'],
            where: run => and(isNull(run.error), isNull(run.finished_at)),
        })
    )
    const failed = createCollection(
        ferrobaseAggregate({
            ...shared,
            groupBy: ['rule'],
            where: run => not(isNull(run.error)),
        })
    )
    const all = { ended, running, failed }
    closed.addEventListener('abort', () => {
        for (const rows of Object.values(all)) void rows.cleanup({ dependents: true })
    })
    return all
}

type Aggregates = ReturnType<typeof aggregatesOf>

const hasErrors = (all: Aggregates) => Object.values(all).some(({ health }) => health.hasErrors)

const aggregates = new WeakMap<Db, Aggregates>()

function sharedAggregates(db: Db): Aggregates {
    const known = aggregates.get(db)
    // An aggregate that ended does not start again
    if (known !== undefined && !hasErrors(known)) return known
    const made = aggregatesOf(db)
    aggregates.set(db, made)
    return made
}

/**
 * The last run of each rule whose runs the user may read, by the id of the rule. It is live, and follows a change after
 * about 250 ms. While `isReady` is false or `isError` is true, a rule with no entry can still have a run.
 */
export function useLastRuns() {
    const db = useDb()
    if (db === null) throw new Error('The last runs need a DataProvider above them')
    // Only at the mount: in each render, one that always fails would start again without end
    const [{ ended, running, failed }] = useState(() => sharedAggregates(db))
    // The keys can be fixed, because the three collections stay the same until the unmount
    const all = [
        useLiveQuery({ queryKey: ['last-runs', 'ended'], query: q => q.from({ run: ended }) }),
        useLiveQuery({ queryKey: ['last-runs', 'running'], query: q => q.from({ run: running }) }),
        useLiveQuery({ queryKey: ['last-runs', 'failed'], query: q => q.from({ run: failed }) }),
    ] as const
    const [{ data: endedRows }, { data: runningRows }, { data: failedRows }] = all
    const lastRuns = useMemo(
        () =>
            newestOfEach([
                ...(endedRows ?? []).map(({ rule, at, matched }) => ({
                    rule,
                    at,
                    state: matched ? ('matched' as const) : ('unmatched' as const),
                })),
                ...(runningRows ?? []).map(({ rule, at }) => ({
                    rule,
                    at,
                    state: 'running' as const,
                })),
                ...(failedRows ?? []).map(({ rule, at }) => ({
                    rule,
                    at,
                    state: 'failed' as const,
                })),
            ]),
        [endedRows, runningRows, failedRows]
    )
    return {
        lastRuns,
        isReady: all.every(({ isReady }) => isReady),
        isError:
            all.some(({ isLoadingError, isCrashed }) => isLoadingError || isCrashed) ||
            hasErrors({ ended, running, failed }),
    }
}
