import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import type {
    DialogButton,
    OpenDialog,
} from '@tinycld/core/client/internal/file-viewer/use-action-dialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Text } from 'react-native'

interface ActionDialogProps {
    opened: OpenDialog | null
    file: FilePreviewSource
    onOpen: (button: DialogButton) => void
    onClose: () => void
}

/** The dialog of the action that was pressed. A part of a package, which can fail to load or throw. */
export function ActionDialog({ opened, file, onOpen, onClose }: ActionDialogProps) {
    if (opened === null) return null
    const { key, label, number, Part } = opened
    const failure = <DialogFailure title={label} onRetry={() => onOpen(opened)} onClose={onClose} />
    return (
        // The number: a dialog that failed must not be there at the next press
        <PartBoundary key={`${key} ${number}`} part={key} fallback={failure}>
            <Part file={file} onClose={onClose} />
        </PartBoundary>
    )
}

interface DialogFailureProps {
    title: string
    onRetry: () => void
    onClose: () => void
}

/** In the place of a dialog that could not show. */
function DialogFailure({ title, onRetry, onClose }: DialogFailureProps) {
    return (
        <Dialog isOpen onClose={onClose} title={title} hasCloseButton={false}>
            <Dialog.Body>
                <Text accessibilityRole="alert" className="text-foreground">
                    Could not open this.
                </Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton label="Close" onPress={onClose} />
                <Dialog.ActionButton label="Try again" onPress={onRetry} requiresServer={false} />
            </Dialog.Footer>
        </Dialog>
    )
}
