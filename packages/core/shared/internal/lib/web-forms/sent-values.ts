import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import {
    type EvalContext,
    evaluate,
    type FormState,
    type FormValues,
} from '@tinycld/core/shared/lib/forms/logic'
import { completeTables } from '@tinycld/core/shared/lib/forms/values'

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

/** What a public page checks and sends for the values of its inputs. A cleared number is no value, as in each form. */
export function outgoingValues(
    def: FormDefinition,
    host: FormHostDef,
    values: FormValues,
    context: EvalContext
): FormValues {
    const complete = completeTables(def, host, values)
    const state = evaluate(def, applyComputed(def, host, complete), context)
    return sentValues(def, state, complete)
}
