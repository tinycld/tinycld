import type { FieldError, FieldErrors } from 'react-hook-form'

/**
 * A field's own error. The error of a table is at `errors[key].root` when the check included a mounted cell (a submit;
 * the resolver nests it under the array), else at `errors[key]`. The errors of the cells stay in their cells.
 */
export function ownErrorOf(entry: FieldErrors[string]): FieldError | undefined {
    const own = [entry, entry?.root].find(e => typeof e?.message === 'string')
    return own as FieldError | undefined
}
