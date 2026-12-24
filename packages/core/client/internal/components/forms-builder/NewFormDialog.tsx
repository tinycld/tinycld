import { type NewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'

export interface NewFormDialogProps {
    isOpen: boolean
    onClose: () => void
    /** `record` stays the same until a save succeeds, so a second press after a lost answer makes no second form. */
    onCreate: (name: string, record: NewRecord) => void
    isSubmitting: boolean
    errorMessage?: string | null
}

/** Give it a new `key` for each open: the next name would else change a form whose save got no answer. */
export function NewFormDialog({
    isOpen,
    onClose,
    onCreate,
    isSubmitting,
    errorMessage,
}: NewFormDialogProps) {
    const record = useNewRecordId()
    return (
        <PromptDialog
            isOpen={isOpen}
            onClose={onClose}
            onSubmit={name => onCreate(name, record)}
            title="New form"
            description="A form is a record type. Its name shows in the type selector."
            placeholder="Bug"
            confirmLabel="Create"
            required
            maxLength={120}
            isSubmitting={isSubmitting}
            errorMessage={errorMessage}
        />
    )
}
