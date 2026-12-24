import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import {
    applyAct,
    type HiddenValues,
    type Kept,
    newKept,
    settleHidden,
    stateOfCreate,
} from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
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
    prepareValues,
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
 *
 * On a public page it also empties each field that a rule hides, and gives the value back when the field shows again.
 */
function useActsOnRules(
    def: FormDefinition,
    host: FormHost,
    { watch, getValues, setValue }: Form,
    ctx: EvalContext,
    isEditable: boolean,
    mode: HiddenValues
) {
    // It outlives a new subscription of the effect
    const keptRef = useRef<Kept | null>(null)

    // An effect, because an act of the user is an event of the form. A render cannot tell it from a live change
    useEffect(() => {
        const isPublic = mode === 'public'
        const hasAction = def.rules.some(r => r.actions.some(a => a.action === 'set_value'))
        if (!isEditable || def.rules.length === 0 || (!hasAction && !isPublic)) return
        const form = { def, host, ctx }
        if (keptRef.current === null) {
            keptRef.current = newKept()
            // The page starts without the defaults that a rule hides: they come back when their fields show
            if (isPublic) settleHidden(form, applyDefaults(def, ctx), mode, keptRef.current)
        }
        const kept = keptRef.current
        let isApplying = false

        const write = (next: FormValues, written: ReadonlySet<string> = new Set()) => {
            const held = getValues()
            isApplying = true
            try {
                for (const [key, value] of Object.entries(next))
                    if (written.has(key) || !Object.is(held[key], value))
                        setValue(key, value, { shouldDirty: true })
            } finally {
                isApplying = false
            }
        }
        const activeNow = () => {
            const { values, state } = settleHidden(form, { ...getValues() }, mode, kept)
            if (isPublic) write(values)
            return new Set(state.activeRules)
        }
        let active = activeNow()

        const { unsubscribe } = watch((_values, { name }) => {
            if (isApplying) return
            // A change of the user has the name of its field
            if (name === undefined) {
                active = activeNow()
                return
            }
            // What the user types replaces what the page kept for the field. A cell is `<field>.<row>.<column>`
            kept.aside.delete(name.split('.')[0])
            const result = applyAct(form, { ...getValues() }, mode, kept, active)
            active = result.active
            write(result.values, result.written)
        })
        return unsubscribe
    }, [def, host, ctx, isEditable, mode, watch, getValues, setValue])
}

function hiddenValuesOf(isStored: boolean, hiddenStaysOnDevice: boolean): HiddenValues {
    if (hiddenStaysOnDevice) return 'public'
    return isStored ? 'edit' : 'create'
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
    const mode = hiddenValuesOf(isStored, hiddenStaysOnDevice)
    useActsOnRules(def, host, form, ctx, isEditable, mode)
    // Rules read the values as the server does: a cleared number is none, and a total has the rows of now. The values of
    // a public page have nothing in a field that a rule hides
    const state = useMemo(
        () =>
            mode === 'create'
                ? stateOfCreate({ def, host, ctx }, values)
                : evaluate(def, prepareValues(def, host, values), ctx),
        [def, host, ctx, values, mode]
    )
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
