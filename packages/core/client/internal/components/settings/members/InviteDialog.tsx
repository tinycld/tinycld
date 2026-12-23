import { InviteForm } from '@tinycld/core/client/components/members/InviteForm'
import { InviteLinkPanel } from '@tinycld/core/client/components/members/InviteLinkPanel'
import { useOnLeave } from '@tinycld/core/client/internal/lib/use-on-leave'
import {
    type InviteMemberOptions,
    type NewInvite,
    useInviteMember,
} from '@tinycld/core/client/lib/members/use-invite-member'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'

interface InviteDialogProps extends InviteMemberOptions {
    isOpen: boolean
    onClose: () => void
}

/** Give it a new `key` for each open. */
export function InviteDialog({ isOpen, onClose, ...options }: InviteDialogProps) {
    const form = useInviteMember(options)
    // A refusal shows in the form, and the answer has the only copy of the link: the form stays until the answer
    const close = () => {
        if (!form.isBusy) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title="Invite a person">
            <Dialog.Body>
                <InviteForm form={form} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={form.isBusy} />
                <Dialog.ActionButton
                    label="Invite"
                    onPress={form.send}
                    isDisabled={form.isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="invite-send"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

/** In the content of a dialog: a sheet keeps its content until it is off the screen. */
function WhenGone({ run }: { run: () => void }) {
    useOnLeave(run)
    return null
}

interface NewLinkDialogProps {
    invite: NewInvite | undefined
    isOpen: boolean
    onClose: () => void
    /** The dialog is closed and off the screen. The caller must forget the link then: it is a secret. */
    onGone: () => void
    onRestoreFocus: () => void
}

/** The link of the invite that the form just sent. */
export function NewLinkDialog(props: NewLinkDialogProps) {
    const { invite, isOpen, onClose, onGone, onRestoreFocus } = props
    if (invite === undefined) return null
    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Invite link"
            onRestoreFocus={onRestoreFocus}
        >
            <Dialog.Body>
                <InviteLinkPanel person={invite.person} link={invite.link} />
                <WhenGone run={onGone} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.ActionButton label="Done" onPress={onClose} requiresServer={false} />
            </Dialog.Footer>
        </Dialog>
    )
}
