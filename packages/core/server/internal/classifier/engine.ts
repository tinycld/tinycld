// The requests to the provider, each with its place in the budget of the month.

import { type Db, kv, log, type Tx, type WriteOptions } from 'ferrobase:server'
import {
    costOf,
    type Decision,
    type Failure,
    readAnswer,
    USD_PER_TOKEN,
} from '@tinycld/core/server/internal/classifier/answer'
import { correctPlace, takePlace } from '@tinycld/core/server/internal/classifier/budget'
import {
    type Connection,
    endPause,
    pause,
    readEndpoint,
    readKey,
} from '@tinycld/core/server/internal/classifier/connection'
import {
    byteLength,
    type Evidence,
    payloadOf,
} from '@tinycld/core/server/internal/classifier/payload'
import { ask } from '@tinycld/core/server/internal/classifier/provider'
import type { RequestError } from '@tinycld/core/server/internal/classifier/steps'
import { allowRequest } from '@tinycld/core/server/rate-limit'

/** The estimate is close to a real cost, so a larger factor is a mistake of the provider or a new price. */
const MOST_ESTIMATES = 100

/** Such a cost can use the budget of the month, and then nothing else says why each request is refused. */
function logHighCost(costUsd: number, estimate: number) {
    if (costUsd <= estimate * MOST_ESTIMATES) return
    log.warn('classifier.cost', 'the provider gave a cost far above the estimate', {
        costUsd,
        estimate,
    })
}

function logFailure(status: number, { error, pause: paused }: Failure) {
    log.warn('classifier.request', 'a request to the provider failed', {
        status,
        error,
        ...(paused && { paused }),
    })
}

interface RequestContext {
    labels: Evidence['labels']
    /** Null: the request does not ask for the budget. */
    budgetUsd: number | null
    limitMs: number
    /** With full authority, outside a transaction. */
    db: Db
    /** Of the transaction that takes the place. */
    options?: WriteOptions
}

export interface Asked {
    answer: Decision | Failure
    costUsd: number
    /** False when the server may not reach the provider. */
    wasSent: boolean
    /** Writes the real cost and a pause. Until then, the estimate has its place in the budget. */
    settle(tx: Tx): Promise<void>
}

/** One request, or null when the budget has no room for it. It throws only when the database fails before the request. */
export async function askInBudget(
    connection: Connection,
    payload: string,
    { labels, budgetUsd, limitMs, db, options }: RequestContext
): Promise<Asked | null> {
    const estimate = (byteLength(payload) / 4) * USD_PER_TOKEN
    const place = await db.transaction(tx => takePlace(tx, estimate, budgetUsd), options)
    if (place === null) return null
    const http = await ask(connection, payload, limitMs)
    if (http === 'refused') {
        const settle = (tx: Tx) => correctPlace(tx, place, 0)
        return { answer: { error: 'unavailable' }, costUsd: 0, wasSent: false, settle }
    }
    if (http === 'lost') {
        const answer = { error: 'transport_error', retryAfterMs: 0 } as const
        return { answer, costUsd: estimate, wasSent: true, settle: async () => {} }
    }
    const answer = readAnswer(http, labels)
    const costUsd = costOf(http)
    const failure = 'error' in answer ? answer : null
    if (costUsd !== null) logHighCost(costUsd, estimate)
    if (failure !== null) logFailure(http.status, failure)
    return {
        answer,
        costUsd: costUsd ?? estimate,
        wasSent: true,
        async settle(tx) {
            if (costUsd !== null) await correctPlace(tx, place, costUsd)
            if (failure?.pause) await pause(failure.pause)
        },
    }
}

const VERIFY_LIMIT = { name: 'classifier-verify', limit: 10, windowMs: 60 * 60_000 }
const VERIFY_TIME_MS = 8_000
const VERIFY_EVIDENCE: Evidence = {
    labels: [
        { name: 'greeting', assignWhen: 'A short friendly hello.' },
        { name: 'other', assignWhen: 'Anything that is not a greeting.' },
    ].map(option => ({ ...option, id: '', label: '', autoAction: false })),
    metadata: { subject: 'Hello there' },
    body: null,
}

export type VerifyError = RequestError | 'missing_key' | 'invalid_endpoint' | 'too_many_requests'

/**
 * Makes one small request. Its success is the only end of a pause, so it asks for neither the pause nor the budget. Gives
 * the problem, or null. `db` is that of a function, with full authority.
 */
export async function verify(db: Db): Promise<VerifyError | null> {
    const endpoint = await readEndpoint()
    if (endpoint === null) return 'invalid_endpoint'
    const key = await readKey()
    if (key === null) return 'missing_key'
    // Each request has a cost
    if (!(await allowRequest({ db, kv }, VERIFY_LIMIT, 'organization'))) return 'too_many_requests'
    const { labels } = VERIFY_EVIDENCE
    const payload = payloadOf(VERIFY_EVIDENCE, 'metadata')
    const context = { labels, budgetUsd: null, limitMs: VERIFY_TIME_MS, db }
    const asked = await askInBudget({ endpoint, key }, payload, context)
    if (asked === null) return 'budget_exceeded'
    await db.transaction(asked.settle)
    if ('error' in asked.answer) return asked.answer.error
    await endPause()
    return null
}
