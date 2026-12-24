import { newId } from '@ferrobase/client'
import {
    type GroupValues,
    groupSchema,
} from '@tinycld/core/client/internal/components/settings/groups/group-schema'
import {
    type Group,
    useSaveGroup,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { useState } from 'react'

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
    // A name of its own for each new group: the form takes the text of a save with the same name that still runs
    const [newName] = useState(newId)
    const live = useLiveForm<GroupValues>({
        schema: groupSchema,
        name: group?.id ?? newName,
        values: { name: group?.name ?? '', description: group?.description ?? '' },
        rootMessage: true,
    })
    const saveGroup = useSaveGroup(group?.id, {
        onSuccess: (groupId, changes) => {
            const { isClean } = live.markSaved(changes)
            // The user can have typed more during the save. For a new group, a second save would make another one.
            if (isClean || group === undefined) onSaved(groupId)
        },
        onError: live.onError,
    })
    const isSaving = saveGroup.isPending
    // The button disables itself; this also stops the Enter key
    const canSave = useWritesAvailable().available && !isSaving
    const saveChanges = async () => {
        const changes = await live.changes()
        if (changes) saveGroup.mutate(changes)
    }
    return {
        control: live.form.control,
        refusal: live.form.formState.errors.root?.message,
        isSaving,
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
