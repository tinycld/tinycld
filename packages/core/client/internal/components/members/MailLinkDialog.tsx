import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput } from '@tinycld/core/client/ui/form'
import { resetRequestSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import type { ReactNode } from 'react'

interface MailLinkDialogProps {
    isOpen: boolean
    onClose: () => void
    title: string
    /** What the link does, and what stops. */
    description: string
    actionLabel: string
    testID: string
    /** For the logs. */
    operation: string
    /** The address that the form starts with. */
    email: string
    send: (email: string) => Promise<MemberLink>
    onSent: (link: MemberLink) => void
    /** The `dialog` of `useReauth`, when `send` needs a proof. */
    proofDialog?: ReactNode
}

/** Sends a new link of a member to an address. Give it a new `key` for each open. */
export function MailLinkDialog(props: MailLinkDialogProps) {
    const { isOpen, onClose, title, description, actionLabel, testID, proofDialog } = props
    const { available: canSend } = useWritesAvailable()
    const { control, error, isBusy, submit } = useAuthForm({
        schema: resetRequestSchema,
        defaultValues: { email: props.email },
        operation: props.operation,
        isReusable: true,
        save: ({ email }) => props.send(email),
        onSaved: link => {
            props.onSent(link)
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
        <Dialog isOpen={isOpen} onClose={close} title={title} description={description}>
            <Dialog.Body>
                <Refusal message={error ?? undefined} />
                <TextInput
                    control={control}
                    name="email"
                    testID={testID}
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
                {proofDialog}
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label={actionLabel}
                    onPress={send}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
