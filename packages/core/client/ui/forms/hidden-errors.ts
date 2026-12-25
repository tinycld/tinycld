import { isRecord } from '@tinycld/core/client/lib/errors'
import type { FormField } from '@tinycld/core/shared/lib/forms/definition'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { FieldErrors, UseFormReturn } from 'react-hook-form'
import { ownErrorOf } from './own-error'

/** The type of an error that stopped a save on a field that a rule hides. */
const STOPPED_SAVE = 'stopped-save'

/** True for an error of a hidden field that the user must see. Any other one is from before, and stops no save. */
export const isErrorOfSave = (type: unknown) => type === 'server' || type === STOPPED_SAVE

/** The error of a field, or the first one of its cells. */
function firstMessage(entry: FieldErrors[string]): string | undefined {
    const own = ownErrorOf(entry)?.message
    if (own) return own
    if (!Array.isArray(entry)) return undefined
    for (const row of entry)
        for (const cell of Object.values(isRecord(row) ? row : {}))
            if (isRecord(cell) && typeof cell.message === 'string') return cell.message
}

/**
 * After the check of a save: names each hidden field that stopped it in the message above the form, because no cell is
 * there to show the error. A field that stopped an earlier save and not this one loses its message.
 */
export function showHiddenErrors(
    form: Pick<UseFormReturn<FormValues>, 'getFieldState' | 'setError' | 'clearErrors'>,
    hidden: readonly FormField[],
    /** The fields of a save that was stopped. */
    stoppedKeys: readonly string[]
) {
    for (const { key, label } of hidden) {
        const { error } = form.getFieldState(key)
        if (!error) continue
        const message = stoppedKeys.includes(key) ? firstMessage(error) : undefined
        if (message) form.setError(key, { type: STOPPED_SAVE, message: `${label}: ${message}` })
        else if (error.type === STOPPED_SAVE) form.clearErrors(key)
    }
}
