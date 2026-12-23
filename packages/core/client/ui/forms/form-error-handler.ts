import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import {
    belongsToForm,
    errorToString,
    extractValidationErrors,
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'

export interface HostFieldErrors {
    /** A message about the record's form as a whole. */
    root?: string
    /** Messages keyed by the form's own field keys. */
    fields: Record<string, string>
}

type HostColumns = Pick<FormHostDef, 'fieldsColumn' | 'formColumn'>

/**
 * Maps the host hook's error keys onto the form: `<fieldsColumn>.<key>`
 * becomes `<key>`, and `<formColumn>` (the record's form itself) becomes a
 * form-level message. A built-in column error already uses the field key.
 */
export function mapHostErrors(host: HostColumns, errors: Record<string, string>): HostFieldErrors {
    const prefix = `${host.fieldsColumn}.`
    const out: HostFieldErrors = { fields: {} }
    for (const [key, message] of Object.entries(errors)) {
        if (key === host.formColumn) out.root = message
        else out.fields[key.startsWith(prefix) ? key.slice(prefix.length) : key] = message
    }
    return out
}

/**
 * The `onError` for a host's create or update mutation: server field errors
 * land on their fields, a form-level error on the form root, and anything
 * else goes to `handleMutationErrorsWithForm` (a toast). That includes the
 * field of a row of another collection in an `atomic` write, which can have
 * the name of a field of the form.
 */
export function formErrorHandler(
    host: HostColumns & Pick<FormHostDef, 'collection'>,
    form: Pick<FormErrorHandler<FormValues>, 'setError' | 'getValues'>,
    operation?: string
) {
    const delegate = handleMutationErrorsWithForm({
        setError: form.setError,
        getValues: form.getValues,
        operation,
        collection: host.collection,
    })
    return (error: unknown) => {
        const found = belongsToForm(error, host.collection) ? extractValidationErrors(error) : null
        if (!found) {
            delegate(error)
            return
        }
        const { root, fields } = mapHostErrors(host, found)
        const errors = { ...fields }
        // Nobody sees the root error of a form that the user left, so the delegate gives it as a message
        if (root && isFormGone(form.setError)) errors[host.formColumn] = root
        else if (root) form.setError('root', { type: 'server', message: root })
        if (Object.keys(errors).length === 0) return
        // Re-keyed for the form; a key the form does not know still ends in the toast.
        delegate({ message: errorToString(error), errors })
    }
}
