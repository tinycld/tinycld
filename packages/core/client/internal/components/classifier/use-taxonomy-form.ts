import { newId } from '@ferrobase/client'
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
import { useEffect, useState } from 'react'
import { useFormState } from 'react-hook-form'

const keyOf = ({ id }: { id: string }) => id

const isSameRow = (a: TaxonomyRowValues, b: TaxonomyRowValues | undefined) =>
    a.id === b?.id &&
    a.name === b.name &&
    a.assignWhen === b.assignWhen &&
    a.autoAction === b.autoAction

const areSameRows = (a: readonly TaxonomyRowValues[], b: readonly TaxonomyRowValues[]) =>
    a.length === b.length && a.every((row, index) => isSameRow(row, b[index]))

/** The form of the labels. It follows the server until the user changes it. */
export function useTaxonomyForm(
    app: string,
    scope: TaxonomyScope,
    presets: readonly TaxonomyPreset[]
) {
    const { control, handleSubmit, setError, getValues, reset } = useForm<TaxonomyFormValues>({
        resolver: zodResolver(taxonomySchema),
        defaultValues: { rows: [] },
    })
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors } = useFormState({ control })
    const list = useFieldArray({ control, name: 'rows', keyName: 'key' })
    const typed = useWatch({ control, name: 'rows' })
    const { rows, isReady, isError, retry, save } = useTaxonomy(app, scope, { setError, getValues })

    /** The rows that the form started from, or that it saved last. */
    const [loaded, setLoaded] = useState<readonly TaxonomyRowValues[]>([])
    const [addedId, setAddedId] = useState<string | null>(null)
    const isDirty = !areSameRows(typed, loaded)
    const { isPending } = save

    // Not `values` with `keepDirtyValues` of the form: it merges by the place of a row, so a row that another person
    // removed or moved would mix two labels
    const canFollow = isReady && !isPending && !isDirty
    useEffect(() => {
        if (!canFollow || areSameRows(rows, loaded)) return
        reset({ rows })
        setLoaded(rows)
    }, [canFollow, rows, loaded, reset])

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
                    setLoaded(next)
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
            // One step changes the places of two neighbours. `fields` has no typed text, so `replace` would lose it.
            const from = order.findIndex((row, index) => row.id !== list.fields[index]?.id)
            if (from !== -1) list.move(from, from + 1)
        },
    })

    function add(): void {
        const id = newId()
        setAddedId(id)
        list.append({ id, name: '', assignWhen: '', autoAction: false }, { shouldFocus: false })
    }

    /** The rows of the preset take the place of all rows. A row with the same name keeps its id, and so its label. */
    function applyPreset(presetId: string): void {
        const preset = presets.find(({ id }) => id === presetId)
        if (preset === undefined) return
        const ids = new Map(getValues('rows').map(({ id, name }) => [sameNameKey(name), id]))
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
        isReady,
        isError,
        retry,
        isSaving: isPending,
        canSave,
        canAdd: list.fields.length < MAX_TAXONOMY_LABELS,
        moves,
        add,
        remove: list.remove,
        applyPreset,
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendRows()
        },
    }
}

export type TaxonomyForm = ReturnType<typeof useTaxonomyForm>
