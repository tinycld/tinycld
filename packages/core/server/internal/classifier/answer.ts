// The check of an answer of the provider. Nothing in an answer is trusted: a text of it goes nowhere but `model`.

import {
    MODEL,
    optionKey,
    type TaxonomyLabel,
} from '@tinycld/core/server/internal/classifier/payload'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export const USD_PER_TOKEN = 0.042 / 1_000_000

const MAX_WAIT_MS = 10_000
/** Another text could be a part of the record or of the request. A user reads this one. */
const MODEL_NAME = /^[\w~.:/-]{1,200}$/
/** How far the sum of the probabilities can be from 1. */
const SUM_TOLERANCE = 0.01

/** Each later call would fail in the same way, so the classifier pauses until an admin verifies the connection. */
export type PauseState = 'auth_failed' | 'no_credits' | 'access_denied'

export type AnswerError =
    | 'authentication_failed'
    | 'insufficient_credits'
    | 'access_denied'
    | 'provider_unavailable'
    | 'request_rejected'
    | 'transport_error'
    /** No key, a wrong endpoint, a pause, or a server or a package that may not reach the provider. */
    | 'unavailable'
    | 'invalid_json'
    | 'missing_answer'
    | 'invalid_choice'
    | 'invalid_confidence'
    | 'invalid_probabilities'

export interface Decision {
    /** The name of the option. */
    label: string
    option: TaxonomyLabel
    /** How clearly the model separates the options, 0 to 1. It is not the probability of the option. */
    confidence: number
    /** By the name of the option. */
    probabilities: Record<string, number>
    /** The model chose an option that does not have its highest probability. */
    argmaxMismatch: boolean
    model: string
}

export interface Failure {
    error: AnswerError
    pause?: PauseState
    /** Only when one more request can have another end: how long the provider wants us to wait. */
    retryAfterMs?: number
}

export interface HttpAnswer {
    status: number
    retryAfter: string | null
    /** Null when it could not be read, or was too large. */
    body: string | null
}

const PAUSES: Readonly<Record<number, Required<Pick<Failure, 'error' | 'pause'>>>> = {
    401: { error: 'authentication_failed', pause: 'auth_failed' },
    402: { error: 'insufficient_credits', pause: 'no_credits' },
    403: { error: 'access_denied', pause: 'access_denied' },
}
const REPEATED: ReadonlySet<number> = new Set([408, 409, 425, 429])

const anObject = z.record(z.string(), z.unknown())
const objectOf = (value: unknown) => anObject.safeParse(value).data ?? {}
// zod refuses NaN and Infinity here
const amount = z.number().nonnegative()
const share = amount.max(1)

function jsonOf(body: string | null): Record<string, unknown> | null {
    try {
        return anObject.safeParse(JSON.parse(body ?? '')).data ?? null
    } catch {
        return null
    }
}

/** What the provider says that the request cost, in USD. Null when it does not say it. */
export function costOf({ body }: HttpAnswer): number | null {
    const usage = objectOf(jsonOf(body)?.usage)
    const cost = amount.safeParse(usage.cost)
    if (cost.success) return cost.data
    const tokens = amount.safeParse(usage.input_tokens)
    return tokens.success ? tokens.data * USD_PER_TOKEN : null
}

function waitOf(retryAfter: string | null): number {
    if (retryAfter === null) return 0
    const wait = /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter) - Date.now()
    return Number.isNaN(wait) ? 0 : Math.min(Math.max(wait, 0), MAX_WAIT_MS)
}

/** The probability of each option in the order of `labels`, or null when they are no probabilities of these options. */
function probabilitiesOf(value: unknown, labels: readonly TaxonomyLabel[]): number[] | null {
    const given = objectOf(value)
    if (Object.keys(given).length !== labels.length) return null
    const all = z.array(share).safeParse(labels.map((_label, index) => given[optionKey(index)]))
    if (!all.success) return null
    const sum = all.data.reduce((total, probability) => total + probability, 0)
    return Math.abs(sum - 1) <= SUM_TOLERANCE ? all.data : null
}

function decisionOf(
    answer: Record<string, unknown>,
    labels: readonly TaxonomyLabel[]
): Decision | Failure {
    const given = objectOf(answer.answers).label
    if (given === undefined) return { error: 'missing_answer' }
    const { choice, ...rest } = objectOf(given)
    const chosen = labels.findIndex((_label, index) => optionKey(index) === choice)
    const option = labels[chosen]
    if (option === undefined) return { error: 'invalid_choice' }
    const confidence = share.safeParse(rest.confidence)
    if (!confidence.success) return { error: 'invalid_confidence' }
    const probabilities = probabilitiesOf(rest.probabilities, labels)
    if (probabilities === null) return { error: 'invalid_probabilities' }
    const { model } = answer
    return {
        label: option.name,
        option,
        confidence: confidence.data,
        probabilities: Object.fromEntries(
            labels.map(({ name }, index) => [name, probabilities[index] ?? 0])
        ),
        argmaxMismatch: (probabilities[chosen] ?? 0) + 1e-9 < Math.max(...probabilities),
        model: typeof model === 'string' && MODEL_NAME.test(model) ? model : MODEL,
    }
}

export function readAnswer(http: HttpAnswer, labels: readonly TaxonomyLabel[]): Decision | Failure {
    const { status } = http
    const paused = PAUSES[status]
    if (paused) return paused
    if (REPEATED.has(status) || status >= 500) {
        return { error: 'provider_unavailable', retryAfterMs: waitOf(http.retryAfter) }
    }
    if (status < 200 || status >= 300) return { error: 'request_rejected' }
    const answer = jsonOf(http.body)
    return answer === null ? { error: 'invalid_json' } : decisionOf(answer, labels)
}
