import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import { sentValues } from '@tinycld/core/shared/internal/lib/web-forms/sent-values'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import {
    applyDefaults,
    type EvalContext,
    evaluate,
    type FormValues,
} from '@tinycld/core/shared/lib/forms/logic'
import {
    buildSchema,
    type HostSchemas,
    withoutHiddenWrongNumbers,
} from '@tinycld/core/shared/lib/forms/values'
import { useEffect, useMemo, useRef } from 'react'
import { type UseFormReturn, useFormState as useControlState, useWatch } from 'react-hook-form'
import type { ZodTypeAny } from 'zod'

/** A stable empty default, so the schema memo does not rebuild on every render. */
const NO_SCHEMAS: HostSchemas = {}

type Form = Pick<UseFormReturn<FormValues>, 'control' | 'watch' | 'getValues' | 'setValue'>

/**
 * Applies the set_value actions of a rule when an act of the user makes the rule active. A rule that became active in
 * another way sets nothing: with the first values, with another record, or with a change of another person. The client
 * or the server that made that change is responsible for it, and a value from here would overwrite theirs.
 */
function useSetValueRules(
    def: FormDefinition,
    host: FormHost,
    { watch, getValues, setValue }: Form,
    ctx: EvalContext,
    isEditable: boolean,
    hiddenStaysOnDevice: boolean
) {
    // What a rule set in a field with Hidden on. It outlives a new subscription of the effect
    const setByRule = useRef(new Map<string, unknown>())

    // An effect, because an act of the user is an event of the form. A render cannot tell it from a live change
    useEffect(() => {
        const hasAction = def.rules.some(r => r.actions.some(a => a.action === 'set_value'))
        const hidden = hiddenStaysOnDevice ? def.fields.filter(f => f.hidden) : []
        if (!isEditable || (!hasAction && hidden.length === 0)) return
        const stateNow = () => evaluate(def, applyComputed(def, host, getValues()), ctx)
        const isHidden = new Set<string>(hidden.map(f => f.key))
        let active = new Set(stateNow().activeRules)
        let isApplying = false

        const apply = () => {
            // Each rule acts one time for each act of the user, so two rules that work against each other end
            const done = new Set<string>()
            for (;;) {
                const { activeRules, setValues } = stateNow()
                const fresh = def.rules.filter(
                    r => activeRules.includes(r.key) && !active.has(r.key) && !done.has(r.key)
                )
                active = new Set(activeRules)
                if (fresh.length === 0) return
                for (const { key, actions } of fresh) {
                    done.add(key)
                    for (const a of actions)
                        if (a.action === 'set_value' && a.field in setValues) {
                            if (isHidden.has(a.field))
                                setByRule.current.set(a.field, setValues[a.field])
                            setValue(a.field, setValues[a.field], { shouldDirty: true })
                        }
                }
            }
        }
        // A field with Hidden on that is not shown holds the value of the owner again, so that no text of the user
        // stays in it: a rule can show such a field and hide it later
        const restoreHidden = () => {
            if (hidden.length === 0) return
            const { fields } = stateNow()
            const defaults = applyDefaults(def, ctx)
            for (const { key } of hidden) {
                if (fields[key]?.visible) continue
                const owner = setByRule.current.has(key)
                    ? setByRule.current.get(key)
                    : defaults[key]
                const value = owner ?? null
                if ((getValues(key) ?? null) !== value) setValue(key, value, { shouldDirty: true })
            }
        }
        const { unsubscribe } = watch((_values, { name }) => {
            if (isApplying) return
            // A change of the user has the name of its field
            if (name === undefined) {
                active = new Set(stateNow().activeRules)
                return
            }
            isApplying = true
            try {
                apply()
                restoreHidden()
            } finally {
                isApplying = false
            }
        })
        return unsubscribe
    }, [def, host, ctx, isEditable, hiddenStaysOnDevice, watch, getValues, setValue])
}

/**
 * The effective state for the current values, recomputed on every change.
 * `ctx` must be referentially stable (memoize it), or the state recomputes every render.
 * The set_value rules act only where the form is editable.
 */
export function useFormState(
    def: FormDefinition,
    host: FormHost,
    form: Form,
    ctx: EvalContext,
    isEditable = false,
    /** The host UI's component schemas (`FormHostUi.schemas`); keep it referentially stable. */
    schemas: HostSchemas = NO_SCHEMAS,
    /** The host UI's whole-record schema (`FormHostUi.recordSchema`); keep it referentially stable. */
    recordSchema?: ZodTypeAny,
    /** The form edits a stored record; its default values are the stored ones. */
    isStored = false,
    /** A public page: it sends nothing that the visitor gave and can no longer see. */
    hiddenStaysOnDevice = false
) {
    const { control } = form
    const values = useWatch({ control }) as FormValues
    const { defaultValues } = useControlState({ control })
    useSetValueRules(def, host, form, ctx, isEditable, hiddenStaysOnDevice)
    // Rules read the computed values, so a rule on a total reacts as rows change.
    const typed = useMemo(() => applyComputed(def, host, values), [def, host, values])
    const state = useMemo(() => evaluate(def, typed, ctx), [def, typed, ctx])
    // The save leaves out a hidden wrong number, so a total on the screen leaves it out too
    const computed = useMemo(() => {
        const stored: FormValues = isStored ? { ...defaultValues } : {}
        const sent = withoutHiddenWrongNumbers(def, host, state, values, stored)
        const shown = hiddenStaysOnDevice ? sentValues(def, state, sent) : sent
        return applyComputed(def, host, { ...stored, ...shown })
    }, [def, host, state, values, isStored, defaultValues, hiddenStaysOnDevice])
    const schema = useMemo(
        () => buildSchema(def, host, state, schemas, recordSchema),
        [def, host, state, schemas, recordSchema]
    )
    return { state, schema, computed }
}

export type UseFormStateResult = ReturnType<typeof useFormState>
