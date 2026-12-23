// The steps of one classification: which request comes next, and what the result is. The job is in `run.ts`.

import type {
    AnswerError,
    Decision,
    Failure,
} from '@tinycld/core/server/internal/classifier/answer'
import type { Stage } from '@tinycld/core/server/internal/classifier/payload'
import type { ClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'

const LEAST_WAIT_MS = 500

/** Where the classification of a group of users is. It is in the payload of a job, so it has no evidence. */
export interface StepState {
    step: number
    stage: Stage
    /** The request of this stage failed one time. */
    isRepeat: boolean
    /** The answer of the first stage, in the second one. Its option is that of one user of the group. */
    first: Decision | null
    /** Of all the requests before this step, for all the users of the group together. */
    costUsd: number
}

export const FIRST_STEP: StepState = {
    step: 0,
    stage: 'metadata',
    isRepeat: false,
    first: null,
    costUsd: 0,
}

/** The errors of a request to the provider. `budget_exceeded`, `payload_too_large` and `unavailable` sent none. */
export type RequestError = AnswerError | 'budget_exceeded' | 'payload_too_large'

export type ClassifyError =
    | RequestError
    /** The user is above the limit of a person. */
    | 'too_many'
    /** `options` or `evidence` of the package threw, took too long, or gave a wrong form. */
    | 'package_failed'
    /** The package is not on this server any more. */
    | 'package_gone'
    /** No run of the job came to its end. */
    | 'interrupted'

export interface Classified extends Decision {
    /** The stage that gave the answer. */
    stage: Stage
    /**
     * Of all the requests of the classification, also of those that failed. Users who share a request share its cost in
     * equal parts, so the sum of their results is the real cost.
     */
    costUsd: number
    error: null
}
export interface NotClassified {
    error: ClassifyError
    costUsd: number
}
export type ClassifyResult = Classified | NotClassified

export type ClassifyStep = { done: ClassifyResult } | { next: StepState; delayMs: number }

export interface StepRules
    extends Pick<ClassifierSettings, 'fullThreshold' | 'autoActionThreshold'> {
    needsFull: boolean
}

/** The end for a request that failed or was not made. The answer of the first stage stays when there is one. */
export function endWithout({ first, costUsd }: StepState, error: ClassifyError): ClassifyStep {
    if (first === null) return { done: { error, costUsd } }
    return { done: { ...first, stage: 'metadata', costUsd, error: null } }
}

const wantsBody = (
    { option, confidence }: Decision,
    { fullThreshold, autoActionThreshold, needsFull }: StepRules
) =>
    confidence < fullThreshold ||
    (needsFull && option.autoAction && confidence < autoActionThreshold)

/** `costUsd` is of this request. */
export function afterAnswer(
    before: StepState,
    answer: Decision | Failure,
    costUsd: number,
    rules: StepRules
): ClassifyStep {
    const state = { ...before, costUsd: before.costUsd + costUsd }
    const step = state.step + 1
    if ('error' in answer) {
        const { error, retryAfterMs } = answer
        if (retryAfterMs === undefined || state.isRepeat) return endWithout(state, error)
        const delayMs = Math.max(retryAfterMs, LEAST_WAIT_MS)
        return { next: { ...state, step, isRepeat: true }, delayMs }
    }
    if (state.stage === 'metadata' && wantsBody(answer, rules)) {
        return {
            next: { ...state, step, stage: 'full', isRepeat: false, first: answer },
            delayMs: 0,
        }
    }
    const { stage } = state
    return { done: { ...answer, stage, costUsd: state.costUsd, error: null } }
}
