import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput, z } from '@tinycld/core/client/ui/form'
import { emailSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useRef } from 'react'
import type { TextInputInstance } from 'react-native'

interface EmailDialogProps extends EmailFormOptions {
    title: string
    isOpen: boolean
    onClose: () => void
    onRestoreFocus: () => void
}

/** Asks for a mail with a link to the new address. Give it a new `key` for each open. */
export function EmailDialog({ title, isOpen, onClose, onRestoreFocus, ...form }: EmailDialogProps) {
    const { control, error, isBusy, send, inputRef, proofDialog } = useEmailForm(form)
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title={title} onRestoreFocus={onRestoreFocus}>
            <Dialog.Body>
                <Refusal message={error ?? undefined} />
                <TextInput
                    control={control}
                    name="email"
                    testID="new-email"
                    label="New email"
                    hint="We send a link to this address."
                    inputRef={inputRef}
                    autoFocus
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    keyboardType="email-address"
                    returnKeyType="send"
                    onSubmitEditing={send}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Send link"
                    onPress={send}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="new-email-send"
                />
            </Dialog.Footer>
            {proofDialog}
        </Dialog>
    )
}

interface EmailFormOptions {
    /** The present email of the account. */
    email: string | null
    onRequested: (email: string) => void
}

/** The server compares two addresses in lower case. */
const otherEmailSchema = (present: string | null) =>
    z.object({
        email: emailSchema.refine(email => email.toLowerCase() !== present?.toLowerCase(), {
            message: 'This is your email already',
        }),
    })

function useEmailForm({ email: present, onRequested }: EmailFormOptions) {
    const inputRef = useRef<TextInputInstance>(null)
    const focusInput = () => {
        if (!isGone()) inputRef.current?.focus()
    }
    const accountStep = useAccountStep()
    // "Send link" is disabled while the proof is open
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusInput })
    const { available: canSend } = useWritesAvailable()
    const { control, error, isBusy, isGone, submit } = useAuthForm({
        schema: otherEmailSchema(present),
        defaultValues: { email: '' },
        operation: 'settings.profile.change-email',
        isReusable: true,
        save: async ({ email }) => {
            try {
                await withProof(() => accountStep(auth => auth.requestEmailChange(email)))
            } catch (failure) {
                focusInput()
                throw failure
            }
        },
        onSaved: (_result, { email }) => onRequested(email),
    })
    return {
        control,
        error,
        isBusy,
        inputRef,
        proofDialog,
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend) submit()
        },
    }
}
