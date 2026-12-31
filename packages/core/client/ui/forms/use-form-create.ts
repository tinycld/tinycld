import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { fillMissing, withoutFilled } from '@tinycld/core/client/internal/lib/forms/missing-values'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { useForm } from '@tinycld/core/client/ui/form'
import { recordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import { settleRecord } from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import {
    applyDefaults,
    type EvalContext,
    evaluate,
    type FormValues,
} from '@tinycld/core/shared/lib/forms/logic'
import { completeTableRows } from '@tinycld/core/shared/lib/forms/table-rows'
import {
    buildSchema,
    emptyTablesOf,
    type HostSchemas,
    prepareValues,
    type SplitValues,
    splitValues,
    type TableRow,
    tableColumnsOf,
} from '@tinycld/core/shared/lib/forms/values'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ZodTypeAny } from 'zod'
import { withoutComputedColumns } from './client-columns'
import { EMPTY_DEFINITION, EMPTY_STATE } from './empty-schema'
import type { FormChoices } from './form-choices'
import { formErrorHandler } from './form-error-handler'
import { sayTablesNotSaved, unsavedTablesOf } from './hidden-tables'
import { isOtherContent, newKeysOf, useLostField } from './use-lost-field'
import { useSchemaRefResolver } from './use-schema-ref-resolver'
import { hiddenKeysOf, useSizeError } from './use-size-error'
import { useTableErrors } from './use-table-errors'
import { withRecordSizeLimit } from './with-record-size-limit'

/** A new record's starting values: no rows in each table, then the defaults, then the caller's. */
function startingValues(
    definition: FormDefinition,
    host: FormHost,
    context: EvalContext,
    given: FormValues
): FormValues {
    return { ...emptyTablesOf(definition, host), ...applyDefaults(definition, context), ...given }
}

/**
 * Create mode: `submit()` gives the values of a new record, split for the host's insert, or null when one is invalid.
 * It leaves out the computed built-in columns, which only the server writes. The host writes the record and the rows of
 * its tables in one `atomic` call.
 */
export function useFormCreate(
    host: FormHost,
    initialFormId: string | undefined,
    context: EvalContext,
    /** Values the caller already has (a title typed in a composer); they win over the defaults. */
    initialValues: FormValues = {},
    /** The host UI's component schemas (`FormHostUi.schemas`), used by every validation here. */
    schemas: HostSchemas = {},
    /** The host UI's whole-record schema (`FormHostUi.recordSchema`), run after the field schemas. */
    recordSchema?: ZodTypeAny
) {
    const choices = useFormsOfHost(host.key)
    return useCreateFromChoices(
        choices,
        host,
        initialFormId,
        context,
        initialValues,
        schemas,
        recordSchema
    )
}

/** `useFormCreate` with the forms of the host from the caller, so that a test needs no server. */
export function useCreateFromChoices(
    { forms, defaultForm, isReady }: FormChoices,
    host: FormHost,
    initialFormId: string | undefined,
    context: EvalContext,
    initialValues: FormValues = {},
    schemas: HostSchemas = {},
    recordSchema?: ZodTypeAny
) {
    // Which type the dialog shows: local UI state until the record exists.
    const [formId, setFormId] = useState(initialFormId ?? defaultForm?.id ?? '')
    const row = forms.find(f => f.id === (formId || defaultForm?.id))
    const definition: FormDefinition | undefined = row?.definition
    const initialSchema = definition
        ? buildSchema(definition, host, evaluate(definition, {}, context), schemas, recordSchema)
        : buildSchema(EMPTY_DEFINITION, host, EMPTY_STATE, schemas)
    // A ref, so an unstable object literal from the caller never re-seeds the form.
    const initial = useRef(initialValues)
    initial.current = initialValues
    const start = definition ? startingValues(definition, host, context, initialValues) : {}
    /** What the form was filled from the last time. */
    const filledFrom = useRef<FormValues>(start)
    const read = (held: FormValues) => withoutFilled(held, filledFrom.current)
    const { schemaRef, resolver } = useSchemaRefResolver(initialSchema, read)
    const form = useForm<FormValues>({ resolver, defaultValues: start, mode: 'onSubmit' })
    useTableErrors(form, definition, host)
    /** What the user gave in another form, for fields that the form of now does not have. */
    const dropped = useRef<FormValues>({})
    /** The values of fields that left the form, which the user knows are lost. */
    const toldLost = useRef<FormValues>({})
    /** The values that are not of the user. After a change of the form, the user's own ones are in `filledFrom` too. */
    const given = useRef<FormValues>(start)
    const isChanged = (key: string) =>
        isOtherContent(read(form.getValues())[key], given.current[key])
    const { lostField, sayLostChanges } = useLostField(
        form,
        { definition, stored: null },
        'create record',
        isChanged
    )
    const sayNewLostChanges = (def: FormDefinition) => {
        const isOfForm = (key: string) => def.fields.some(f => f.key === key)
        const changed = Object.entries(read(form.getValues())).filter(([key]) => isChanged(key))
        const told = toldLost.current
        toldLost.current = Object.fromEntries(
            [...Object.entries(dropped.current), ...changed].filter(([key]) => !isOfForm(key))
        )
        sayLostChanges(newKeysOf(toldLost.current, told))
    }

    const fill = useCallback(
        (values: FormValues, notOfUser = values) => {
            filledFrom.current = values
            given.current = notOfUser
            form.reset(fillMissing(values, Object.keys(form.getValues())))
        },
        [form]
    )

    // The one effect here: the live query can resolve after first render, when
    // defaultValues were already taken, so seed once per form id as it arrives.
    const seededFormId = useRef<string | null>(null)
    const resolvedId = row?.id
    useEffect(() => {
        if (!definition || !resolvedId || seededFormId.current === resolvedId) return
        seededFormId.current = resolvedId
        // Else another default form later would take the place of this one, over what the user typed
        setFormId(resolvedId)
        fill(startingValues(definition, host, context, initial.current))
    }, [definition, resolvedId, fill, context, host])

    const switchForm = (nextId: string) => {
        const next = forms.find(f => f.id === nextId)
        if (!next) return
        const current: FormValues = { ...form.getValues() }
        // A field that only `dropped` has is null or absent in the form
        for (const [key, value] of Object.entries(dropped.current)) current[key] ??= value
        const given = next.definition.fields.map(f => f.key as string)
        const left = Object.fromEntries(
            Object.entries(current).filter(
                ([key]) => !given.includes(key) && (key in dropped.current || isChanged(key))
            )
        )
        const returned = Object.keys(dropped.current).filter(key => given.includes(key))
        const kept: FormValues = {}
        for (const f of next.definition.fields) {
            const value = current[f.key]
            if (value === undefined || value === null || value === '') continue
            const columns = tableColumnsOf(host, f)
            // The new form's columns may differ; a missing cell would take a neighbour's value on a move.
            kept[f.key] =
                columns && Array.isArray(value)
                    ? completeTableRows(columns, value as TableRow[])
                    : value
        }
        const untouched = Object.fromEntries(
            Object.entries(kept).filter(([key]) => !returned.includes(key) && !isChanged(key))
        )
        dropped.current = left
        fill(
            startingValues(next.definition, host, context, kept),
            startingValues(next.definition, host, context, untouched)
        )
        seededFormId.current = nextId
        setFormId(nextId)
    }

    /** What a submit writes. */
    const writeNow = (def: FormDefinition) => {
        const none = emptyTablesOf(def, host)
        const typed = read(form.getValues())
        const { state, sentOf } = settleRecord({ def, host, ctx: context }, typed, none)
        // A table that is not sent has no rows, and a total over it is 0
        const recordOf = (values: FormValues) => ({ ...none, ...sentOf(values) })
        const splitOf = (values: FormValues) =>
            splitValues(host, def, prepareValues(def, host, recordOf(values)))
        const { fields } = splitOf(typed)
        const hidden = hiddenKeysOf(def, state)
        const sizeProblem = recordSizeProblem({ definition: def, fields, stored: null, hidden })
        return { state, sentOf, recordOf, splitOf, sizeProblem }
    }
    const noteSize = useSizeError(form, () =>
        definition ? writeNow(definition).sizeProblem : null
    )

    const submit = async (): Promise<SplitValues | null> => {
        if (!definition) {
            // While the forms load, the dialog shows that itself
            const message = 'This form is no longer available. Select another form.'
            if (isReady) form.setError('root', { type: 'custom', message })
            return null
        }
        const { state, sentOf, recordOf, splitOf, sizeProblem } = writeNow(definition)
        const schema = buildSchema(definition, host, state, schemas, recordSchema, recordOf)
        schemaRef.current = withRecordSizeLimit(schema, sizeProblem)
        let out: SplitValues | null = null
        await form.handleSubmit(values => {
            const unsaved = unsavedTablesOf(definition, host, values, sentOf(values))
            sayTablesNotSaved(unsaved, 'create record')
            out = withoutComputedColumns(host, splitOf(values))
        })()
        // The problem is of the values of this submit, and the check of one field comes later
        schemaRef.current = schema
        noteSize(sizeProblem)
        sayNewLostChanges(definition)
        return out
    }

    return {
        form,
        schemaRef,
        definition,
        formId: row?.id ?? '',
        switchForm,
        submit,
        onError: formErrorHandler(host, form, 'create record', lostField),
        isReady,
    }
}
