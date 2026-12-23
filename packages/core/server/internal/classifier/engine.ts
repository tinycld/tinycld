// The requests of a classification, each with its place in the budget of the month.

import { type Db, db, kv, log, type WriteOptions } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    costOf,
    type Decision,
    type Failure,
    readAnswer,
    USD_PER_TOKEN,
} from '@tinycld/core/server/internal/classifier/answer'
import {
    correctPlace,
    type Place,
    takePlace,
} from '@tinycld/core/server/internal/classifier/budget'
import {
    type Connection,
    connect,
    endPause,
    pause,
    readEndpoint,
    readKey,
} from '@tinycld/core/server/internal/classifier/connection'
import type { ClassifierEngine } from '@tinycld/core/server/internal/classifier/entries'
import {
    byteLength,
    type Evidence,
    payloadOf,
} from '@tinycld/core/server/internal/classifier/payload'
import { ask } from '@tinycld/core/server/internal/classifier/provider'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'
import {
    afterAnswer,
    type ClassifyError,
    endWithout,
} from '@tinycld/core/server/internal/classifier/steps'
import { allowRequest } from '@tinycld/core/server/rate-limit'

interface Caller {
    db: Db
    /**
     * The options of a transaction. In a job, each has a new key: a job that runs again makes a new request, which must be
     * counted too, and the stored answer of the first run would hide it. Such a transaction also takes no number, so
     * the writes of the package keep theirs.
     */
    options(): WriteOptions | undefined
}

const ofJob: Caller = { db, options: () => ({ key: `classifier-${crypto.randomUUID()}` }) }

interface Settled {
    place: Place
    costUsd: number | null
    failure: Failure | null
}

/** A failure here must not lose the answer, which has its cost. The estimate then stays. */
async function settle({ db, options }: Caller, { place, costUsd, failure }: Settled) {
    if (costUsd === null && !failure?.pause) return
    try {
        await db.transaction(async tx => {
            if (costUsd !== null) await correctPlace(tx, place, costUsd)
            if (failure?.pause) await pause(failure.pause)
        }, options())
    } catch (error) {
        log.error('classifier.settle', 'the result of a request was not written', {
            pause: failure?.pause,
            ...kindOfError(error),
        })
    }
}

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

interface Asked {
    answer: Decision | Failure
    costUsd: number
}

/** One request, or null when the budget has no room for it. It throws only when the database fails before the request. */
async function askInBudget(
    connection: Connection,
    payload: string,
    labels: Evidence['labels'],
    budgetUsd: number | null,
    caller: Caller
): Promise<Asked | null> {
    const estimate = (byteLength(payload) / 4) * USD_PER_TOKEN
    const place = await caller.db.transaction(
        tx => takePlace(tx, estimate, budgetUsd),
        caller.options()
    )
    if (place === null) return null
    const http = await ask(connection, payload)
    if (http === 'refused') {
        await settle(caller, { place, costUsd: 0, failure: null })
        return { answer: { error: 'unavailable' }, costUsd: 0 }
    }
    if (http === 'lost') {
        return { answer: { error: 'transport_error', retryAfterMs: 0 }, costUsd: estimate }
    }
    const answer = readAnswer(http, labels)
    const costUsd = costOf(http)
    const failure = 'error' in answer ? answer : null
    await settle(caller, { place, costUsd, failure })
    if (costUsd !== null) logHighCost(costUsd, estimate)
    if (failure !== null) {
        const { error, pause: paused } = failure
        log.warn('classifier.request', 'a request to the provider failed', {
            status: http.status,
            error,
            ...(paused && { paused }),
        })
    }
    return { answer, costUsd: costUsd ?? estimate }
}

export const engine: ClassifierEngine = {
    isAvailable: async () => (await connect()) !== null,
    async step(state) {
        const { evidence, stage } = state
        const connection = await connect()
        if (connection === null) return endWithout(state, 'unavailable')
        if (evidence === null) return endWithout(state, 'payload_too_large')
        const settings = await readClassifierSettings(db)
        const payload = payloadOf(evidence, stage)
        const { labels } = evidence
        const asked = await askInBudget(connection, payload, labels, settings.budgetUsd, ofJob)
        if (asked === null) return endWithout(state, 'budget_exceeded')
        return afterAnswer(state, asked.answer, asked.costUsd, settings)
    },
}

const VERIFY_LIMIT = { name: 'classifier-verify', limit: 10, windowMs: 60 * 60_000 }
const VERIFY_EVIDENCE: Evidence = {
    labels: [
        { name: 'greeting', assignWhen: 'A short friendly hello.' },
        { name: 'other', assignWhen: 'Anything that is not a greeting.' },
    ].map(option => ({ ...option, id: '', label: '', autoAction: false })),
    metadata: { subject: 'Hello there' },
    body: null,
}

export type VerifyError = ClassifyError | 'missing_key' | 'invalid_endpoint' | 'too_many_requests'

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
    const payload = payloadOf(VERIFY_EVIDENCE, 'metadata')
    const caller = { db, options: () => undefined }
    const { labels } = VERIFY_EVIDENCE
    const asked = await askInBudget({ endpoint, key }, payload, labels, null, caller)
    if (asked === null) return 'budget_exceeded'
    if ('error' in asked.answer) return asked.answer.error
    await endPause()
    return null
}
