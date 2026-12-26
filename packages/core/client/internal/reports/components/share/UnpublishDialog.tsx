import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'

const DRAFT_AGAIN = 'It is a draft again. Only its owner and the people with a share can open it.'
// The rules do not let this person read the shares, so the text cannot say which of the two happens
const OWNER_REMOVED =
    'Its owner was removed. If nobody has a share, nobody can open this report as a draft. It is then deleted.'

interface UnpublishDialogProps {
    isVisible: boolean
    title: string
    owner: string
    isSubmitting: boolean
    onClose: () => void
    onConfirm: () => void
}

/** Asks a person who loses the report with the unpublish: see `losesOnUnpublish`. */
export function UnpublishDialog({ isVisible, ...props }: UnpublishDialogProps) {
    if (!isVisible) return null
    return <OpenUnpublishDialog {...props} />
}

function OpenUnpublishDialog(props: Omit<UnpublishDialogProps, 'isVisible'>) {
    const { title, owner, isSubmitting, onClose, onConfirm } = props
    const { record, isLoading } = useRecord(useUsers(), owner)
    const isOwnerThere = record !== undefined && record.deleted !== true
    const effect = isOwnerThere ? DRAFT_AGAIN : OWNER_REMOVED
    const message = isLoading ? undefined : `You lose this report. ${effect}`
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={onConfirm}
            title={`Unpublish “${title}”?`}
            message={message}
            confirmLabel="Unpublish"
            confirmTestID="report-unpublish-confirm"
            isSubmitting={isSubmitting || isLoading}
            isDestructive
        />
    )
}
