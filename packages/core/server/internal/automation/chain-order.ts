// The order of the chains of one event. The rules of an event can need more than one dispatch job, and each one makes a
// chain of step jobs for its runs. A chain starts when the one before it has ended. The chains of other events do not
// wait.
//
// No job waits: a chain that must not start yet is in `kv`, under the last run of the chain before it, and what ends that
// run starts it. The keys of the order have no end of their own, because nothing says how long a chain takes: the end of
// the chain deletes them, and `sweepChains` deletes those of a chain that nothing can end.

import type { Db } from 'ferrobase:server'
import { CLAIM_TTL_MS } from '@tinycld/core/server/internal/automation/budget'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { STEP_JOB, type StepPayload } from '@tinycld/core/server/internal/automation/runs'

type Kv = EngineServer['kv']
type Server = Pick<EngineServer, 'jobs' | 'kv'>

/** The chain had its turn after this run. Two jobs can see that a run of a deleted rule is gone. */
const afterRunKey = (runId: string) => `after-run:${runId}`
/** A chain that ends with this run has not ended, and another chain can come after it. Its value is the time. */
const OPEN = 'open-chain:'
const openKey = (runId: string) => `${OPEN}${runId}`
/** The runs of the chain that waits for the one that ends with this run. */
const NEXT = 'next-chain:'
const nextKey = (runId: string) => `${NEXT}${runId}`
/** A run of a chain that started late, from a daily job. It is old and not lost. */
const lateKey = (runId: string) => `late-run:${runId}`

/**
 * Takes the one turn after a run: true for the first caller only. Call all the functions of this file that write in a
 * transaction: the server runs one transaction at a time.
 */
export const takeTurnAfter = (runId: string, kv: Kv) =>
    kv.set(afterRunKey(runId), true, { ifAbsent: true, ttl: CLAIM_TTL_MS })

async function enqueueChain(runIds: string[], { jobs }: Server) {
    const step: StepPayload = { runIds, action: 0 }
    await jobs.enqueue(STEP_JOB, step)
}

/**
 * Starts a chain now, or after the chain that ends with the run `prior`. With `hasNext`, a later part of the event can
 * make a chain that waits for this one.
 */
export async function startChain(
    runIds: string[],
    { prior, hasNext = false }: { prior?: string; hasNext?: boolean },
    server: Server
) {
    const { kv } = server
    const last = runIds.at(-1)
    if (last === undefined) return
    if (hasNext) await kv.set(openKey(last), Date.now())
    if (prior === undefined || (await kv.get(openKey(prior))) === null) {
        return enqueueChain(runIds, server)
    }
    await kv.set(nextKey(prior), runIds)
}

/**
 * The chain that ends with this run has ended: starts the one that waits for it. With `isLate`, a daily job starts it,
 * and the job of the lost runs must not end its runs before they start.
 */
export async function startChainAfter(runId: string, server: Server, { isLate = false } = {}) {
    const { kv } = server
    // No part of the event came after this chain
    if ((await kv.get(openKey(runId))) === null) return
    await kv.delete(openKey(runId))
    const runIds = await kv.get<string[]>(nextKey(runId))
    if (runIds === null) return
    await kv.delete(nextKey(runId))
    if (isLate) {
        for (const id of runIds) await kv.set(lateKey(id), true, { ttl: CLAIM_TTL_MS })
    }
    await enqueueChain(runIds, server)
}

async function entriesOf<T>(kv: Kv, prefix: string) {
    const entries: { key: string; value: T }[] = []
    let after: string | null = null
    do {
        const page: Awaited<ReturnType<typeof kv.list<T>>> = await kv.list<T>({
            prefix,
            limit: 1000,
            ...(after !== null && { after }),
        })
        entries.push(...page)
        after = page.more ? page.cursor : null
    } while (after !== null)
    return entries
}

/** Gives the check for a run that is old and not lost: its chain waits, or it started late. */
export async function notLost(kv: Kv) {
    const waiting = new Set((await entriesOf<string[]>(kv, NEXT)).flatMap(({ value }) => value))
    return async (runId: string) => waiting.has(runId) || (await kv.get(lateKey(runId))) !== null
}

/**
 * Ends the order of the chains that nothing can end: the rule of the last run was deleted, with its runs, after the jobs
 * of the chain were lost, so the run is in no list of open runs. `before` is the time before which a chain is lost.
 */
export async function sweepChains(db: Db, server: Server, before: number) {
    for (const { key, value } of await entriesOf<number>(server.kv, OPEN)) {
        if (value >= before) continue
        const runId = key.slice(OPEN.length)
        await db.transaction(
            async tx => {
                const run = await tx.get('core/rule_runs', runId, { fields: ['finished_at'] })
                // With no end, the job of the lost runs ends the run, and that starts the next chain
                if (run !== null && run.finished_at === null) return
                await takeTurnAfter(runId, server.kv)
                await startChainAfter(runId, server, { isLate: true })
            },
            { key: `sweep-chain-${runId}` }
        )
    }
}
