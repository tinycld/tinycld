import { useMailInviteLink } from '@tinycld/core/client/internal/components/members/use-invite-link'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { InviteLink } from '@tinycld/core/client/internal/lib/members/invite-steps'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import type { InvitedPerson } from '@tinycld/core/client/lib/members/use-invite-member'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput } from '@tinycld/core/client/ui/form'
import { resetRequestSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'

interface MailLinkDialogProps {
    person: Pick<InvitedPerson, 'id' | 'email'>
    isOpen: boolean
    onClose: () => void
    onSent: (link: InviteLink) => void
}

/** Give it a new `key` for each open. */
export function MailLinkDialog({ person, isOpen, onClose, onSent }: MailLinkDialogProps) {
    const mailLink = useMailInviteLink(person.id)
    const { available: canSend } = useWritesAvailable()
    const { control, error, isBusy, submit } = useAuthForm({
        schema: resetRequestSchema,
        defaultValues: { email: person.email },
        operation: 'members.mail-invite-link',
        isReusable: true,
        save: ({ email }) => mailLink(email),
        onSaved: link => {
            onSent(link)
            onClose()
        },
    })
    const send = () => {
        if (canSend) submit()
    }
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Email a new link"
            description="This makes a new link and sends it. An older link then stops."
        >
            <Dialog.Body>
                <Refusal message={error ?? undefined} />
                <TextInput
                    control={control}
                    name="email"
                    testID="invite-link-email"
                    label="Send to"
                    hint="The email of the account does not change."
                    autoFocus
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    keyboardType="email-address"
                    returnKeyType="send"
                    onSubmitEditing={send}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Send new link"
                    onPress={send}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
