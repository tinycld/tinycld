import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import type { RemoveLoss } from '../../lib/access'

const MESSAGES: Record<RemoveLoss, string> = {
    'deletes-report': 'Nobody can open this report then. It is deleted.',
    'loses-access': 'You lose this report.',
}

/** Asks before a removal that takes the report away: see `removeLoss`. */
export function RemoveShareDialog({
    loss,
    onClose,
    onConfirm,
}: {
    /** Null: no question is open. */
    loss: RemoveLoss | null
    onClose: () => void
    onConfirm: () => void
}) {
    if (loss === null) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={onConfirm}
            title="Remove access?"
            message={MESSAGES[loss]}
            confirmLabel="Remove"
            confirmTestID="report-share-remove-confirm"
            isDestructive
        />
    )
}
