import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormState, FormValues } from '@tinycld/core/shared/lib/forms/logic'

/**
 * The values that go out from a public page: none of a field that a rule hides, because the visitor can no longer see
 * what they gave. A field with Hidden on stays: the renderer keeps the value of the owner in it while it is not shown.
 */
export function sentValues(def: FormDefinition, state: FormState, values: FormValues): FormValues {
    const out: FormValues = { ...values }
    for (const field of def.fields) {
        if (!field.hidden && state.fields[field.key]?.visible === false) delete out[field.key]
    }
    return out
}
