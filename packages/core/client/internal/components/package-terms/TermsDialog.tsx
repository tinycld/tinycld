import { TermsDocument } from '@tinycld/core/client/internal/components/package-terms/TermsDocument'
import type {
    Decision,
    PackageTermsEntry,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useState } from 'react'

interface TermsDialogProps {
    /** The app whose terms show. Null closes the dialog. */
    entry: PackageTermsEntry | null
    onClose: () => void
    onDecide: (entry: PackageTermsEntry, decision: Decision) => void
    isSubmitting: boolean
}

/** The last entry that was there: on a phone, the dialog still shows it while it slides out. */
function useLastEntry(entry: PackageTermsEntry | null): PackageTermsEntry | null {
    const [last, setLast] = useState(entry)
    if (entry !== null && entry !== last) setLast(entry)
    return entry ?? last
}

/** The terms of one app in a dialog. For accepted terms it has only `Close`. `Agree` has no shortcut on purpose. */
export function TermsDialog({ entry, onClose, onDecide, isSubmitting }: TermsDialogProps) {
    const shown = useLastEntry(entry)
    const canDecline = shown?.state === 'pending' && !shown.isDeclined
    // Without the dialog, a refusal would show with nothing around it that tells what it is about
    const close = () => {
        if (!isSubmitting) onClose()
    }
    if (shown === null) return null
    return (
        <Dialog
            isOpen={entry !== null}
            onClose={close}
            title={`Terms of ${shown.name}`}
            size="xl"
            testID="pkg-terms-dialog"
        >
            <Dialog.Body>
                <TermsDocument version={shown.version} body={shown.body} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton
                    onPress={close}
                    label={shown.state === 'accepted' ? 'Close' : 'Not now'}
                    isDisabled={isSubmitting}
                    testID="pkg-terms-dialog-close"
                />
                <DeclineAction
                    isVisible={canDecline}
                    isDisabled={isSubmitting}
                    onPress={() => onDecide(shown, 'declined')}
                />
                <AgreeAction
                    isVisible={shown.state === 'pending'}
                    showsReason={!canDecline}
                    isDisabled={isSubmitting}
                    onPress={() => onDecide(shown, 'accepted')}
                />
            </Dialog.Footer>
        </Dialog>
    )
}

interface ActionProps {
    isVisible: boolean
    isDisabled: boolean
    onPress: () => void
}

function DeclineAction({ isVisible, isDisabled, onPress }: ActionProps) {
    if (!isVisible) return null
    return (
        <Dialog.ActionButton
            label="Decline"
            onPress={onPress}
            isDisabled={isDisabled}
            isDestructive
            testID="pkg-terms-dialog-decline"
        />
    )
}

interface AgreeActionProps extends ActionProps {
    /** False when `Decline` shows it. */
    showsReason: boolean
}

function AgreeAction({ isVisible, showsReason, isDisabled, onPress }: AgreeActionProps) {
    if (!isVisible) return null
    return (
        <Dialog.ActionButton
            label="Agree"
            showsReason={showsReason}
            onPress={onPress}
            isDisabled={isDisabled}
            testID="pkg-terms-dialog-agree"
        />
    )
}
