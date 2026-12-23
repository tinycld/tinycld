import type { ReadDb } from 'ferrobase:server'
import { classifierEngine } from '@tinycld/core/server/internal/classifier/entries'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'
import type { ClassifyState, ClassifyStep } from '@tinycld/core/server/internal/classifier/steps'

export type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'
export {
    type ClassificationInput,
    saveClassification,
} from '@tinycld/core/server/internal/classifier/save'
export {
    type ClassifyError,
    type ClassifyRequest,
    type ClassifyResult,
    type ClassifyState,
    type ClassifyStep,
    startClassify,
} from '@tinycld/core/server/internal/classifier/steps'

/**
 * Whether the classifier has a key and is not paused. Ask it before you enqueue a classification. It works in a job, an
 * `after` hook, a route and a function. In another hook it throws, because no secret can be read there.
 */
export const classifierAvailable = (): Promise<boolean> => classifierEngine().isAvailable()

/**
 * Does the next step of a classification, with one request at most. It gives the result, or the state for the next job.
 *
 * The manifest of your package needs `capabilities.fetch` with the host of the provider, `openrouter.ai`: the server
 * checks the package whose job makes the request, which is not core. Without it, each result has the error `unavailable`.
 *
 * Call it only in a job. It needs up to 8 s of the 10 s of a job, so call it one time in a run. A problem of the provider,
 * the key or the budget is an `error` in the result, and never a throw.
 *
 * A job that runs again after a stop or an error makes the request again. Each request has its own cost and is counted
 * one time, so such a run costs one more request, and the spend of the month stays correct.
 */
export const classifyStep = (state: ClassifyState): Promise<ClassifyStep> =>
    classifierEngine().step(state)

/** The confidence from which a package may act by itself on an option with `autoAction`. `db` must read `core/settings`. */
export const autoActionThreshold = async (db: ReadDb): Promise<number> =>
    (await readClassifierSettings(db)).autoActionThreshold
