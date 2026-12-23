import { LabelManagerPanel } from '@tinycld/core/client/internal/components/labels/LabelManagerPanel'
import { Dialog } from '@tinycld/core/client/ui/dialog'

interface LabelManagerDialogProps {
    isVisible: boolean
    onClose: () => void
}

/** The labels of the settings in a dialog, for a screen that puts labels on its records. */
export function LabelManagerDialog({ isVisible, onClose }: LabelManagerDialogProps) {
    return (
        <Dialog isOpen={isVisible} onClose={onClose} title="Labels" size="md">
            <Dialog.Body>
                <LabelManagerPanel />
            </Dialog.Body>
        </Dialog>
    )
}
