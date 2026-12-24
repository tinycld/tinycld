import type { ReadDb } from 'ferrobase:server'
import {
    addSource,
    type ClassificationSource,
    fromCore,
} from '@tinycld/core/server/internal/classifier/entries'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'

export type {
    ClassificationEvidence,
    ClassificationOptions,
    ClassificationSource,
    ClassifiedRecord,
} from '@tinycld/core/server/internal/classifier/entries'
export type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'
export {
    type ClassificationRequest,
    requestClassification,
} from '@tinycld/core/server/internal/classifier/request'
export type { ClassifyError, ClassifyResult } from '@tinycld/core/server/internal/classifier/steps'

/**
 * Gives core the functions of a package for the classifier. Call it at the top of the server entry of the package, one
 * time, with the name of the package. An error in the source stops the load of the server code.
 *
 * Core calls the provider in a job of its own, so the manifest of the package needs no `capabilities` for it.
 */
export const provideClassification = (app: string, source: ClassificationSource): void =>
    addSource(app, source)

/**
 * Whether the classifier has a key and is not paused. Without it, each request ends with the error `unavailable`. It works
 * in a job, an `after` hook, a route and a function. In another hook it throws, because no secret can be read there.
 */
export const classifierAvailable = (): Promise<boolean> => fromCore().isAvailable()

/** The confidence from which a package may act by itself on an option with `autoAction`. `db` must read `core/settings`. */
export const autoActionThreshold = async (db: ReadDb): Promise<number> =>
    (await readClassifierSettings(db)).autoActionThreshold
