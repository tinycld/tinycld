// The steps of one classification: which request comes next, and what the result is. The job is in `run.ts`.

import type {
    AnswerError,
    Decision,
    Failure,
} from '@tinycld/core/server/internal/classifier/answer'
import type { Stage } from '@tinycld/core/server/internal/classifier/payload'
import type { ClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'

const LEAST_WAIT_MS = 500

/** How many times core calls the functions of a package for one request. The waits are those of a job that fails. */
export const PACKAGE_TRIES = 5
const PACKAGE_WAIT_MS = 10_000

/** Where the classification of a group of users is. It is in the payload of a job, so it has no evidence. */
export interface StepState {
    stage: Stage
    /** The request of this stage failed one time. */
    isRepeat: boolean
    /** How many times a function of the package failed since the last request. */
    failures: number
    /** The answer of the first stage, in the second one. Its option is that of one user of the group. */
    first: Decision | null
    /** Of all the requests before this step, for all the users of the group together. */
    costUsd: number
}

export const FIRST_STEP: StepState = {
    stage: 'metadata',
    isRepeat: false,
    failures: 0,
    first: null,
    costUsd: 0,
}

/** The errors of a request to the provider. `budget_exceeded`, `payload_too_large` and `unavailable` sent none. */
export type RequestError = AnswerError | 'budget_exceeded' | 'payload_too_large'

export type ClassifyError =
    | RequestError
    /** The user is above the limit of a person. */
    | 'too_many'
    /** At each try, `options` or `evidence` of the package threw, took too long, or gave a wrong form. */
    | 'package_failed'
    /** The package is not on this server any more. */
    | 'package_gone'
    /** No run of a job came to its end. */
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

/** The same step again after an error of the package, or the end after the last try. */
export function afterPackageError(state: StepState): ClassifyStep {
    const failures = state.failures + 1
    if (failures >= PACKAGE_TRIES) return endWithout(state, 'package_failed')
    return { next: { ...state, failures }, delayMs: PACKAGE_WAIT_MS * 2 ** state.failures }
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
    const state = { ...before, failures: 0, costUsd: before.costUsd + costUsd }
    if ('error' in answer) {
        const { error, retryAfterMs } = answer
        if (retryAfterMs === undefined || state.isRepeat) return endWithout(state, error)
        const delayMs = Math.max(retryAfterMs, LEAST_WAIT_MS)
        return { next: { ...state, isRepeat: true }, delayMs }
    }
    if (state.stage === 'metadata' && wantsBody(answer, rules)) {
        return {
            next: { ...state, stage: 'full', isRepeat: false, first: answer },
            delayMs: 0,
        }
    }
    const { stage } = state
    return { done: { ...answer, stage, costUsd: state.costUsd, error: null } }
}
