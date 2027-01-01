// The order of the chains of one event. The rules of an event can need more than one dispatch job, and each one makes a
// chain of step jobs for its runs. A chain starts when the one before it has ended. The chains of other events do not
// wait.
//
// No job waits: a chain that must not start yet is in `kv`, under the last run of the chain before it, and the step that
// ends that run starts it.

import { CLAIM_TTL_MS } from '@tinycld/core/server/internal/automation/budget'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { STEP_JOB, type StepPayload } from '@tinycld/core/server/internal/automation/runs'

type Kv = EngineServer['kv']
type Server = Pick<EngineServer, 'jobs' | 'kv'>

/** The chain had its turn after this run. Two jobs can see that a run of a deleted rule is gone. */
const afterRunKey = (runId: string) => `after-run:${runId}`
/** The runs of the chain that waits for the one that ends with this run. */
const nextChainKey = (runId: string) => `next-chain:${runId}`
const heldKey = (runId: string) => `held-run:${runId}`

/** Whether no step of the run waits for a turn after it. Call all these functions in a transaction. */
export const takeTurnAfter = (runId: string, kv: Kv) =>
    kv.set(afterRunKey(runId), true, { ifAbsent: true, ttl: CLAIM_TTL_MS })

/** A run of a chain that did not start yet. It is not lost, also when it is old. */
export const isHeld = async (runId: string, kv: Kv) => (await kv.get(heldKey(runId))) !== null

async function markHeld(runIds: readonly string[], kv: Kv) {
    for (const runId of runIds) await kv.set(heldKey(runId), true, { ttl: CLAIM_TTL_MS })
}

async function enqueueChain(runIds: string[], { jobs }: Server) {
    const step: StepPayload = { runIds, action: 0 }
    await jobs.enqueue(STEP_JOB, step)
}

/** Starts a chain now, or after the chain that ends with the run `prior`. */
export async function startChain(runIds: string[], prior: string | undefined, server: Server) {
    const { kv } = server
    if (runIds.length === 0) return
    if (prior === undefined || (await kv.get(afterRunKey(prior))) !== null) {
        return enqueueChain(runIds, server)
    }
    await kv.set(nextChainKey(prior), runIds, { ttl: CLAIM_TTL_MS })
    await markHeld(runIds, kv)
}

/**
 * Starts the chain that waits for the end of this run. With `isLate`, the daily job ends the runs of the chain before,
 * and it must not end those of this one before they start.
 */
export async function startChainAfter(runId: string, server: Server, { isLate = false } = {}) {
    const { kv } = server
    const runIds = await kv.get<string[]>(nextChainKey(runId))
    if (runIds === null) return
    await kv.delete(nextChainKey(runId))
    if (isLate) await markHeld(runIds, kv)
    await enqueueChain(runIds, server)
}
