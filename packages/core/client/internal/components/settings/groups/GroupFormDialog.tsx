import {
    type GroupValues,
    groupSchema,
} from '@tinycld/core/client/internal/components/settings/groups/group-schema'
import {
    type Group,
    useSaveGroup,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput, useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { useRef } from 'react'

interface GroupFormDialogProps {
    title: string
    isOpen: boolean
    onClose: () => void
    onSaved: (groupId: string) => void
    /** The group to change. Without it, the dialog makes a new one. */
    group?: Group
}

/** Give it a new `key` for each open: the form then starts from the saved group. */
export function GroupFormDialog({ title, isOpen, onClose, ...form }: GroupFormDialogProps) {
    const { control, refusal, isSaving, save } = useGroupForm(form)
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isSaving) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title={title}>
            <Dialog.Body>
                <Refusal message={refusal} />
                <TextInput
                    control={control}
                    name="name"
                    label="Name"
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={save}
                />
                <TextInput
                    control={control}
                    name="description"
                    label="Description"
                    returnKeyType="done"
                    onSubmitEditing={save}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={save}
                    isDisabled={isSaving}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function useGroupForm({ group, onSaved }: Pick<GroupFormDialogProps, 'group' | 'onSaved'>) {
    const { control, handleSubmit, setError, getValues, formState } = useForm<GroupValues>({
        resolver: zodResolver(groupSchema),
        defaultValues: { name: group?.name ?? '', description: group?.description ?? '' },
    })
    const { dirtyFields } = formState
    const record = useNewRecordId()
    const saveGroup = useSaveGroup(group?.id, record, { setError, getValues, rootMessage: true })
    const isSaving = saveGroup.isPending
    // The button disables itself; this also stops the Enter key
    const canSave = useWritesAvailable().available && !isSaving
    // A save that failed can be stored, so a field that the user puts back goes out too
    const changed = useRef(new Set<keyof GroupValues>())
    const save = handleSubmit(values => {
        if (!canSave) return
        if (dirtyFields.name) changed.current.add('name')
        if (dirtyFields.description) changed.current.add('description')
        saveGroup.mutate({ values, changed: changed.current }, { onSuccess: onSaved })
    })
    const refusal = formState.errors.root?.message
    return { control, refusal, isSaving, save: () => void save() }
}
