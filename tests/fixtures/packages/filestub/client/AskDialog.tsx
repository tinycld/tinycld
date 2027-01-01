import type { PreviewActionDialogProps } from '@tinycld/core/client/file-viewer/types'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Text } from 'react-native'

/** A dialog of an action of a package, above the viewer. */
export default function AskDialog({ file, onClose }: PreviewActionDialogProps) {
    return (
        <Dialog isOpen onClose={onClose} title="Ask about the file">
            <Dialog.Body>
                <Text className="text-foreground">{`The file ${file.displayName}`}</Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={onClose} />
            </Dialog.Footer>
        </Dialog>
    )
}
