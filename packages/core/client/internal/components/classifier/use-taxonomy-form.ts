import { newId } from '@ferrobase/client'
import { areSameRows } from '@tinycld/core/client/internal/lib/classifier/same-rows'
import { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import {
    MAX_TAXONOMY_LABELS,
    sameNameKey,
    type TaxonomyFormValues,
    type TaxonomyPreset,
    type TaxonomyRowValues,
    taxonomySchema,
} from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import { type TaxonomyScope, useTaxonomy } from '@tinycld/core/client/lib/classifier/use-taxonomy'
import { useFieldArray, useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import { useMemo, useState } from 'react'
import { createFormControl, useFormState } from 'react-hook-form'

const keyOf = ({ id }: { id: string }) => id

/** The form of the labels. It follows the server until the user changes it. */
export function useTaxonomyForm(
    app: string,
    scope: TaxonomyScope,
    presets: readonly TaxonomyPreset[]
) {
    // Before `useForm`, whose `values` need what the user typed and if a save runs
    const [{ formControl }] = useState(() =>
        createFormControl<TaxonomyFormValues>({ defaultValues: { rows: [] } })
    )
    const { control, handleSubmit, setError, clearErrors, getValues, reset, resetDefaultValues } =
        formControl
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors, defaultValues } = useFormState({ control })
    const typed = useWatch({ control, name: 'rows' })
    const { rows, isReady, isError, retry, save } = useTaxonomy(app, scope, { setError, getValues })
    const { isPending } = save

    /** The rows that the form started from, or that it saved last. Each write of them here has whole rows. */
    const loaded = (defaultValues?.rows ?? []) as readonly TaxonomyRowValues[]
    const isDirty = !areSameRows(typed, loaded)

    // Only while the form has no change, and not with `keepDirtyValues`: it merges by the place of a row, so a row that
    // another person removed or moved would mix two labels
    const canFollow = isReady && !isPending && !isDirty
    const values = useMemo(() => (canFollow ? { rows } : undefined), [canFollow, rows])
    useForm({ formControl, resolver: zodResolver(taxonomySchema), values })
    const list = useFieldArray({ control, name: 'rows', keyName: 'key' })
    const [addedId, setAddedId] = useState<string | null>(null)

    // The form gets the rows after the first render that has them
    const isFilled = isDirty || loaded.length > 0 || rows.length === 0

    /** A refusal is about the rows before the change. */
    const clearRefusal = () => clearErrors('root')

    const canSave = isReady && isDirty && !isPending
    const sendRows = handleSubmit(({ rows: next }) => {
        // A copy: the form changes its own rows in place
        const before = getValues('rows').map(row => ({ ...row }))
        save.mutate(
            { rows: next, loaded },
            {
                onSuccess: () => {
                    // The user can type during the save. The form then keeps that, as a change of the saved rows.
                    if (areSameRows(getValues('rows'), before)) reset({ rows: next })
                    else resetDefaultValues({ rows: next })
                },
            }
        )
    })

    const nameOf = (id: string) => typed.find(row => row.id === id)?.name.trim() || 'the new label'
    const moves = useRowMoves({
        data: list.fields,
        keyExtractor: keyOf,
        labelOf: ({ id }) => nameOf(id),
        onReorder: order => {
            clearRefusal()
            // One step changes the places of two neighbours. `fields` has no typed text, so `replace` would lose it.
            const from = order.findIndex((row, index) => row.id !== list.fields[index]?.id)
            if (from !== -1) list.move(from, from + 1)
        },
    })

    function add(): void {
        const id = newId()
        clearRefusal()
        setAddedId(id)
        list.append({ id, name: '', assignWhen: '', autoAction: false }, { shouldFocus: false })
    }

    function remove(index: number): void {
        clearRefusal()
        list.remove(index)
    }

    /** The rows of the preset take the place of all rows. A row with the same name keeps its id, and so its label. */
    function applyPreset(presetId: string): void {
        const preset = presets.find(({ id }) => id === presetId)
        if (preset === undefined) return
        const ids = new Map(getValues('rows').map(({ id, name }) => [sameNameKey(name), id]))
        clearRefusal()
        setAddedId(null)
        list.replace(
            preset.rows.map(row => ({ ...row, id: ids.get(sameNameKey(row.name)) ?? newId() }))
        )
    }

    const listMessage = errors.rows?.root?.message ?? errors.rows?.message
    return {
        control,
        rows: list.fields.map(({ id }) => ({
            id,
            name: nameOf(id),
            isAdded: id === addedId,
            // The label of a saved row keeps its name
            isRenamed: loaded.some(row => row.id === id && row.name !== nameOf(id)),
        })),
        /** What no field shows, for a `FormErrorSummary`. */
        listErrors: {
            root: { type: 'form', message: listMessage ?? errors.root?.message ?? '' },
        },
        /** For `onValueChange` of each input. */
        clearRefusal,
        isReady: isReady && isFilled,
        isError,
        retry,
        isDirty,
        isSaving: isPending,
        canSave,
        canAdd: list.fields.length < MAX_TAXONOMY_LABELS,
        moves,
        add,
        remove,
        applyPreset,
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendRows()
        },
    }
}

export type TaxonomyForm = ReturnType<typeof useTaxonomyForm>
