import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { explained, saved } from '@tinycld/core/client/internal/lib/refusals'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'

export interface LabelInput {
    name: string
    color: string
}

export type NewLabel = LabelInput & { record: NewRecord; isShared?: boolean }

export const CREATE_TEXTS = {
    rule_denied: 'You cannot make this label.',
    conflict: 'The label was not saved. Try again.',
}
export const UPDATE_TEXTS = {
    rule_denied: 'You cannot change this label.',
    not_found: 'This label does not exist now.',
    conflict: 'The label was not saved. Try again.',
}

/** The writes of a label, for the function of a mutation. */
export function useLabelWrites() {
    const { userId } = useFerrobase()
    const labels = usePackage('core').collection(schema.labels)

    const update = (id: string, changed: Partial<LabelInput>) =>
        labels.update(id, draft => {
            Object.assign(draft, changed)
        })

    const change = async (id: string, { name, color }: Partial<LabelInput>) => {
        if (!labels.has(id)) throw new UserError(UPDATE_TEXTS.not_found)
        const changed = {
            ...(name !== undefined && { name }),
            ...(color !== undefined && { color }),
        }
        if (Object.keys(changed).length > 0) await saved(update(id, changed), () => false)
    }

    const create = ({ record, name, color, isShared = false }: NewLabel) => {
        const kind = isShared
            ? ({ scope: 'shared', user: null } as const)
            : ({ scope: 'personal', user: userId } as const)
        return saveNewRecord(labels, record, {
            values: { name, color },
            insert: id => labels.insert({ id, name, color, ...kind }),
            change: update,
        })
    }

    return { create, change }
}

type SentLabel = Partial<LabelInput & { isShared: boolean }>

interface SaveLabelOptions {
    /** The label to change. Without it, the save makes `record`. */
    labelId: string | undefined
    record: NewRecord
    /** All the values of a new label. A save has only those that the user changed. */
    defaults: LabelInput
    onSuccess: (labelId: string, changes: SentLabel) => void
    onError: (error: unknown, changes: SentLabel) => void
}

/** The save of the dialog of a label, with the `changes()` of its live form. It gives the id. */
export function useSaveLabel(options: SaveLabelOptions) {
    const { labelId, record, defaults, onSuccess, onError } = options
    const { create, change } = useLabelWrites()
    return useMutation({
        mutationFn: async (changes: SentLabel) => {
            if (labelId !== undefined) {
                await change(labelId, changes)
                return labelId
            }
            // The record has another id after the save
            const { id } = record.store.getState()
            await create({ record, ...defaults, ...changes })
            return id
        },
        onSuccess,
        onError: (error, changes) => {
            const texts = labelId === undefined ? CREATE_TEXTS : UPDATE_TEXTS
            onError(explained(error, texts), changes)
        },
    })
}
