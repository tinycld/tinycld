import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { lostChangeText } from '@tinycld/core/shared/internal/lib/forms/messages'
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

/** Where a save takes the custom values from. `stored` is the column of the record, and a new record has none. */
export type LostSource = { definition: FormDefinition | undefined; stored: unknown }

const hasField = ({ definition }: LostSource, key: string) =>
    definition?.fields.some(f => f.key === key) ?? false
const storedValue = ({ stored }: LostSource, key: string) =>
    (stored as FormValues | null | undefined)?.[key]

/** A save from `now` does not send the value that the server refused in a save from `before`. */
export const isLostValueGone = (key: string | null, before: LostSource, now: LostSource) =>
    key !== null &&
    !hasField(now, key) &&
    (hasField(before, key) || !sameValue(storedValue(before, key), storedValue(now, key)))

const isNothing = (value: unknown) =>
    value === undefined ||
    value === null ||
    value === '' ||
    value === false ||
    (Array.isArray(value) && !value.length)

/**
 * True when the user loses something with `typed`, over `before`. An input that the user cleared again can hold an empty
 * text or null, and a toggle set on and off again holds false. A zero is a value that the user gave.
 */
export const isOtherContent = (typed: unknown, before: unknown) =>
    !(isNothing(typed) && isNothing(before)) && !sameValue(typed, before)

/** The keys of `lost` that the user does not know yet. `told` has the lost values of the save before. */
export const newKeysOf = (lost: FormValues, told: FormValues) =>
    Object.keys(lost).filter(key => !(key in told && sameValue(told[key], lost[key])))

/**
 * Takes the message about a lost field away when the live form or the live record comes, because the next save does not
 * send the old value. When they came before the refusal, the message stays until the next save: else nobody would see it.
 * It also stays when the user changed the field: the live form can come before anybody reads it. Then the next save calls
 * `sayLostChanges`.
 */
export function useLostField(
    { clearErrors, getFieldState }: Form,
    source: LostSource,
    operation: string,
    isChanged: (key: string) => boolean
) {
    const labels = useRef(new Map<string, string>())
    const now = useRef(source)
    const shown = useRef<{ key: string; message: string; source: LostSource }>(null)
    const isKept = useRef(false)

    useLayoutEffect(() => {
        now.current = source
        for (const f of source.definition?.fields ?? []) labels.current.set(f.key, f.label)
    })
    // An effect, because the error is state of react-hook-form
    useEffect(() => {
        const lost = shown.current
        if (isKept.current || !lost || !isLostValueGone(lost.key, lost.source, source)) return
        if (isChanged(lost.key)) return
        shown.current = null
        // Another error can have its place
        if (getFieldState('root').error?.message === lost.message) clearErrors('root')
    })

    const lostField: LostField = {
        labelOf: key => labels.current.get(key),
        noteShown: (key, message) => {
            shown.current = { key, message, source: now.current }
        },
    }
    /** For a form that saves by itself: the message stays until a save has the other changes. */
    const keepLostMessage = () => {
        isKept.current = true
    }
    /** Outside the form, because the field and the message above the form are gone. */
    const sayLostChanges = (keys: readonly string[]) => {
        for (const key of keys)
            showErrorNotice({
                title: "Your change wasn't saved",
                body: lostChangeText(labels.current.get(key) ?? key),
                operation,
            })
    }
    return { lostField, keepLostMessage, sayLostChanges }
}
