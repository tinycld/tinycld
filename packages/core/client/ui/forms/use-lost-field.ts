import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { UseFormReturn } from 'react-hook-form'

type Form = Pick<UseFormReturn<FormValues>, 'clearErrors' | 'getFieldState'>

/** What `formErrorHandler` needs for the refusal of a value that the form of the record does not have on the server. */
export interface LostField {
    /** The label that the person saw, also after the field left the form. */
    labelOf: (key: string) => string | undefined
    /** The message shows above the form now. */
    noteShown: (key: string, message: string) => void
}

const hasField = (definition: FormDefinition | undefined, key: string) =>
    definition?.fields.some(f => f.key === key) ?? false

/**
 * Takes the message about a lost field away when the live form or the live record comes, because the next save does not
 * send the old value. When they came before the refusal, the message stays until the next save: else nobody would see it.
 */
export function useLostField(
    { clearErrors, getFieldState }: Form,
    definition: FormDefinition | undefined,
    /** The stored custom values. A new record has none. */
    stored: unknown
): LostField {
    const storedValue = (key: string) => (stored as FormValues | null | undefined)?.[key]
    const labels = useRef(new Map<string, string>())
    const now = useRef({ definition, storedValue })
    const shown = useRef<{ key: string; message: string; hadField: boolean; value: unknown }>(null)

    useLayoutEffect(() => {
        now.current = { definition, storedValue }
        for (const f of definition?.fields ?? []) labels.current.set(f.key, f.label)
    })
    // An effect, because the error is state of react-hook-form
    useEffect(() => {
        const lost = shown.current
        if (!lost || hasField(definition, lost.key)) return
        if (!lost.hadField && sameValue(lost.value, storedValue(lost.key))) return
        shown.current = null
        // Another error can have its place
        if (getFieldState('root').error?.message === lost.message) clearErrors('root')
    })

    return {
        labelOf: key => labels.current.get(key),
        noteShown: (key, message) => {
            const hadField = hasField(now.current.definition, key)
            shown.current = { key, message, hadField, value: now.current.storedValue(key) }
        },
    }
}
