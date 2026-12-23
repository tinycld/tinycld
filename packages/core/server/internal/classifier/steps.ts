// The steps of one classification: which request comes next, and what the result is. The requests are in `engine.ts`.

import type {
    AnswerError,
    Decision,
    Failure,
} from '@tinycld/core/server/internal/classifier/answer'
import {
    type Evidence,
    fitEvidence,
    type Stage,
    type TaxonomyLabel,
} from '@tinycld/core/server/internal/classifier/payload'
import type { ClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'

const LEAST_WAIT_MS = 500

export interface ClassifyRequest {
    /** The package that asks. */
    app: string
    /** The options, two or more, each with its own name. */
    labels: readonly TaxonomyLabel[]
    /**
     * What each request sends, such as `subject` and `from`. A text has at most 512 bytes, and `snippet` 1,200. A longer
     * one loses its end. An empty one is not sent.
     */
    metadata: Readonly<Record<string, string>>
    /** The text of the record, at most 5,000 bytes of it. Only the second request sends it. Without it there is none. */
    body?: string
    /**
     * True when the package acts by itself on an option with `autoAction`. The second request then also comes when the
     * first answer is such an option with a confidence below `autoActionThreshold`.
     */
    needsFull?: boolean
}

/**
 * Where a classification is. It has the evidence, which can be private. So put it only in the payload of a job, and never
 * in a row or a log. As JSON it stays below the 256 KiB of a payload.
 */
export interface ClassifyState {
    app: string
    /** Null when the options and the metadata are too large for a request. */
    evidence: Evidence | null
    needsFull: boolean
    stage: Stage
    /** The request of this stage failed one time. */
    isRepeat: boolean
    /** The answer of the first stage, in the second one. */
    first: Decision | null
    costUsd: number
}

/** `budget_exceeded`, `payload_too_large` and `unavailable` sent no request. */
export type ClassifyError = AnswerError | 'budget_exceeded' | 'payload_too_large'

export interface Classified extends Decision {
    /** The stage that gave the answer. */
    stage: Stage
    /** Of all the requests of the classification, also of those that failed. */
    costUsd: number
    error: null
}
export interface NotClassified {
    error: ClassifyError
    costUsd: number
}
export type ClassifyResult = Classified | NotClassified

export type ClassifyStep = { done: ClassifyResult } | { next: ClassifyState; delayMs: number }

/** Cuts the evidence to its limits. It throws for a list of options that no model can choose from. */
export function startClassify(request: ClassifyRequest): ClassifyState {
    const { app, metadata, body, needsFull = false } = request
    // Not the objects of the caller: a full row would go in the payload of the job
    const labels = request.labels.map(({ id, label, name, assignWhen, autoAction }) => ({
        id,
        label,
        name,
        assignWhen,
        autoAction,
    }))
    if (labels.length < 2) throw new Error(`classifier: ${app} gave fewer than two options`)
    if (new Set(labels.map(({ name }) => name)).size < labels.length) {
        throw new Error(`classifier: ${app} gave two options with one name`)
    }
    return {
        app,
        evidence: fitEvidence(labels, metadata, body),
        needsFull,
        stage: 'metadata',
        isRepeat: false,
        first: null,
        costUsd: 0,
    }
}

/** The end for a request that failed or was not made. The answer of the first stage stays when there is one. */
export function endWithout({ first, costUsd }: ClassifyState, error: ClassifyError): ClassifyStep {
    if (first === null) return { done: { error, costUsd } }
    return { done: { ...first, stage: 'metadata', costUsd, error: null } }
}

function wantsBody(
    { evidence, needsFull }: ClassifyState,
    { option, confidence }: Decision,
    { fullThreshold, autoActionThreshold }: ClassifierSettings
) {
    if (!evidence?.body) return false
    return (
        confidence < fullThreshold ||
        (needsFull && option.autoAction && confidence < autoActionThreshold)
    )
}

/** `costUsd` is of this request. */
export function afterAnswer(
    before: ClassifyState,
    answer: Decision | Failure,
    costUsd: number,
    settings: ClassifierSettings
): ClassifyStep {
    const state = { ...before, costUsd: before.costUsd + costUsd }
    if ('error' in answer) {
        const { error, retryAfterMs } = answer
        if (retryAfterMs === undefined || state.isRepeat) return endWithout(state, error)
        const delayMs = Math.max(retryAfterMs, LEAST_WAIT_MS)
        return { next: { ...state, isRepeat: true }, delayMs }
    }
    if (state.stage === 'metadata' && wantsBody(state, answer, settings)) {
        return { next: { ...state, stage: 'full', isRepeat: false, first: answer }, delayMs: 0 }
    }
    const { stage } = state
    return { done: { ...answer, stage, costUsd: state.costUsd, error: null } }
}
