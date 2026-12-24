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
}

/**
 * What the renderer's error summary lists and when it shows. `all` lists every
 * error once the form was submitted or a step attempted. `root` lists only what
 * no cell shows, whenever it exists: the no-field (server) error, and the
 * server's error of a hidden field. An edit save patches without a
 * submit, so `isSubmitted` would hide its refusal, and the other field errors
 * already render inline in their cells. `root` reads only
 * `errors.root.message`: a nested root key (`errors.root.server`) is not
 * summarized.
 */
export function submitSummary(
    state: SubmitSummaryState,
    summary: SubmitSummaryKind
): { errors: FieldErrors; isEnabled: boolean; title?: null } {
    if (summary === 'all') {
        const isEnabled = state.isSubmitted || state.attempted
        return { errors: state.errors, isEnabled, ...titleOf(state.errors) }
    }
    // A `{ root }` literal does not type-check: FieldErrors' index signature
    // clashes with its own `root` type, so the key is set on a typed object.
    const unseen: FieldErrors = {}
    if (state.errors.root?.message) unseen.root = state.errors.root
    // The schema checks no hidden field, so an older error of it on one blocks no save and is not listed
    for (const key of state.hiddenKeys) {
        const error = ownErrorOf(state.errors[key])
        if (error?.type === 'server') unseen[key] = error
    }
    return { errors: unseen, isEnabled: Object.keys(unseen).length > 0, ...titleOf(unseen) }
}

/**
 * No title above a refusal of the whole form alone, such as of a form that cannot be read: its text says all, and the
 * person has nothing to correct. Without `title`, the summary has its usual one.
 */
function titleOf(errors: FieldErrors): { title?: null } {
    const keys = Object.keys(errors)
    return keys.length === 1 && keys[0] === 'root' ? { title: null } : {}
}
