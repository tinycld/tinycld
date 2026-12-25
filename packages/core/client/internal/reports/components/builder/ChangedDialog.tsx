// Save found that the report changed after the builder opened it. The builder stays until the user answers.
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { Text } from 'react-native'

const COPY_SHORTCUT: ButtonShortcut = { keys: '$mod+Shift+s', scope: 'modal', allowInInputs: true }
const TITLE = 'This report changed'
const MESSAGE =
    'This report changed after you opened it. If you save, the parts that you changed replace theirs. The rest stays.'

interface ChangedDialogProps {
    isOpen: boolean
    onCancel: () => void
    onSaveCopy: () => void
    onOverwrite: () => void
}

export function ChangedDialog({ isOpen, onCancel, onSaveCopy, onOverwrite }: ChangedDialogProps) {
    return (
        <Dialog isOpen={isOpen} onClose={onCancel} title={TITLE} hasCloseButton={false}>
            <Dialog.Body testID="report-changed-dialog">
                <Text className="text-sm text-foreground">{MESSAGE}</Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton
                    onPress={onCancel}
                    label="Cancel"
                    testID="report-changed-cancel"
                />
                <ShortcutButton
                    testID="report-changed-copy"
                    label="Save a copy"
                    shortcut={COPY_SHORTCUT}
                    variant="outline"
                    size="sm"
                    onPress={onSaveCopy}
                />
                <Dialog.ActionButton
                    testID="report-changed-overwrite"
                    label="Overwrite"
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    onPress={onOverwrite}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
