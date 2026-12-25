import { useDeleteAccount } from '@tinycld/core/client/internal/components/settings/account-access/use-delete-account'
import { DraftsNote } from '@tinycld/core/client/internal/components/settings/DraftsNote'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useRemovalDrafts } from '@tinycld/core/client/internal/lib/members/use-removal-drafts'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { confirmTextSchema, isFormSubmittable, TextInput } from '@tinycld/core/client/ui/form'
import { useRef } from 'react'
import { useFormState } from 'react-hook-form'
import { Text, type TextInputInstance } from 'react-native'

function useDeleteForm(isOpen: boolean) {
    const { user } = useAuth()
    // A user with only a username has no email
    const expected = user.email ?? user.name
    const input = useRef<TextInputInstance>(null)
    const focusInput = () => {
        if (!form.isGone()) input.current?.focus()
    }
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusInput })
    const deleteAccount = useDeleteAccount(withProof)
    const drafts = useRemovalDrafts(user.id, isOpen)
    const { available: canSend } = useWritesAvailable()
    const form = useAuthForm({
        schema: confirmTextSchema(expected, { ignoreCase: true }),
        defaultValues: { confirm: '' },
        operation: 'settings.account-access.delete',
        isReusable: true,
        save: async () => {
            try {
                await deleteAccount()
            } catch (failure) {
                // The browser took the focus from the button, which was off
                focusInput()
                throw failure
            }
        },
    })
    const isReady = isFormSubmittable(useFormState({ control: form.control }))
    return {
        ...form,
        expected,
        input,
        proofDialog,
        drafts,
        canDelete: isReady && !form.isBusy,
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend && isReady) form.submit()
        },
    }
}

/** Give it a new `key` for each open. */
export function DeleteAccountDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    const { control, error, isBusy, expected, input, proofDialog, drafts, canDelete, send } =
        useDeleteForm(isOpen)
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Delete my account"
            initialFocusRef={input}
            testID="account-delete-dialog"
        >
            <Dialog.Body>
                <Refusal message={error ?? undefined} />
                <Text className="text-sm text-foreground">
                    This is final, also for your work: nobody can give the account or the work back
                    to you. Your name and your picture stay on the work. Your report drafts that are
                    not shared are deleted.
                </Text>
                <DraftsNote isVisible count={drafts} testID="account-delete-drafts" />
                <Text className="text-sm text-foreground">
                    Your rules stop, and also the rules of the organization that run as you. An
                    owner or an admin can turn on a rule of the organization again.
                </Text>
                <TextInput
                    control={control}
                    name="confirm"
                    testID="account-delete-email"
                    label={`Type ${expected} to confirm`}
                    inputRef={input}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    returnKeyType="done"
                    onSubmitEditing={send}
                />
                {proofDialog}
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label={isBusy ? 'Deleting…' : 'Delete my account'}
                    onPress={send}
                    isDisabled={!canDelete}
                    isDestructive
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="account-delete-confirm"
                />
            </Dialog.Footer>
        </Dialog>
    )
}
