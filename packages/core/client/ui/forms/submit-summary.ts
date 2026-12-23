import type { FieldErrors } from 'react-hook-form'
import { ownErrorOf } from './own-error'

export type SubmitSummaryKind = 'all' | 'root'

interface SubmitSummaryState {
    errors: FieldErrors
    isSubmitted: boolean
    /** A wizard Next that failed counts as an attempt, before any submit. */
    attempted: boolean
    /** The fields that a rule hides, so no cell shows their errors. */
    hiddenKeys: readonly string[]
    /** The tables of `hiddenKeys`: the schema checks a table also while it is hidden. */
    hiddenTables: readonly string[]
}

/**
 * What the renderer's error summary lists and when it shows. `all` lists every
 * error once the form was submitted or a step attempted. `root` lists only what
 * no cell shows, whenever it exists: the no-field (server) error, and an error
 * of a hidden field that blocks the save. An edit save patches without a
 * submit, so `isSubmitted` would hide its refusal, and the other field errors
 * already render inline in their cells. `root` reads only
 * `errors.root.message`: a nested root key (`errors.root.server`) is not
 * summarized.
 */
export function submitSummary(
    state: SubmitSummaryState,
    summary: SubmitSummaryKind
): { errors: FieldErrors; isEnabled: boolean } {
    if (summary === 'all')
        return { errors: state.errors, isEnabled: state.isSubmitted || state.attempted }
    // A `{ root }` literal does not type-check: FieldErrors' index signature
    // clashes with its own `root` type, so the key is set on a typed object.
    const unseen: FieldErrors = {}
    if (state.errors.root?.message) unseen.root = state.errors.root
    // The schema checks no other hidden field, so an older error of it on one blocks no save and is not listed
    for (const key of state.hiddenKeys) {
        const error = ownErrorOf(state.errors[key])
        const isOfTable = error?.type === 'custom' && state.hiddenTables.includes(key)
        if (error?.type === 'server' || isOfTable) unseen[key] = error
    }
    return { errors: unseen, isEnabled: Object.keys(unseen).length > 0 }
}
