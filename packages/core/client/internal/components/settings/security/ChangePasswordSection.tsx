import { NewPasswordFields } from '@tinycld/core/client/internal/components/connect/NewPasswordFields'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { useRefreshSecurity } from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { newPasswordSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { type Ref, useRef, useState } from 'react'
import { Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

export function ChangePasswordSection() {
    const { dialog, open, close } = useDialogs<'change', never>('change')
    const [isChanged, setIsChanged] = useState(false)
    const refresh = useRefreshSecurity()
    const button = useRef<ViewInstance>(null)
    const touchTarget = useTouchTarget()
    return (
        <SettingsGroup title="Password">
            <View className="p-4">
                <Text className="mb-3 text-sm text-muted-foreground">
                    A new password signs you out on each other device. App passwords continue to
                    work.
                </Text>
                <View className="flex-row">
                    <Button
                        // The type of the library says that the ref gets the props, and it gets the view
                        ref={button as unknown as Ref<never>}
                        testID="change-password"
                        variant="outline"
                        size="sm"
                        className={touchTarget}
                        onPress={() => {
                            setIsChanged(false)
                            open('change')
                        }}
                    >
                        <ButtonText>Change password</ButtonText>
                    </Button>
                </View>
                <View accessibilityLiveRegion="polite" testID="change-password-note">
                    <ChangedNote isVisible={isChanged} />
                </View>
            </View>
            <ChangePasswordDialog
                key={dialog.id}
                isOpen={dialog.isOpen}
                onClose={close}
                onChanged={() => {
                    setIsChanged(true)
                    close()
                    // The server ended the other sessions
                    void refresh()
                }}
                onRestoreFocus={() => {
                    if (button.current) moveFocus(button.current)
                }}
            />
        </SettingsGroup>
    )
}

function ChangedNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="mt-3 rounded-lg bg-surface-secondary p-3">
            <Text className="text-sm text-foreground">
                Your password is changed. Each other device is signed out.
            </Text>
        </View>
    )
}

interface ChangePasswordDialogProps {
    isOpen: boolean
    onClose: () => void
    onChanged: () => void
    onRestoreFocus: () => void
}

function ChangePasswordDialog(props: ChangePasswordDialogProps) {
    const { isOpen, onClose, onChanged, onRestoreFocus } = props
    const form = useChangePassword(onChanged)
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (form.isBusy) return
        form.reset()
        onClose()
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Change password"
            onRestoreFocus={onRestoreFocus}
        >
            <Dialog.Body>
                <Refusal message={form.error ?? undefined} />
                <NewPasswordFields
                    control={form.control}
                    label="New password"
                    autoFocus
                    inputRef={form.inputRef}
                    onSubmit={form.send}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={form.isBusy} />
                <Dialog.ActionButton
                    label="Change password"
                    onPress={form.send}
                    isDisabled={form.isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="change-password-save"
                />
            </Dialog.Footer>
            {form.proofDialog}
        </Dialog>
    )
}

/**
 * No field for the present password: the server takes none here. It wants a proof, which can also need a second factor,
 * and `withProof` asks for that when the last one is old.
 */
function useChangePassword(onChanged: () => void) {
    const inputRef = useRef<TextInputInstance>(null)
    const focusInput = () => {
        if (!isGone()) inputRef.current?.focus()
    }
    const accountStep = useAccountStep()
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusInput })
    const { available: canSend } = useWritesAvailable()
    const { control, error, isBusy, isGone, reset, submit } = useAuthForm({
        schema: newPasswordSchema,
        defaultValues: { password: '', confirmPassword: '' },
        operation: 'settings.security.change-password',
        isReusable: true,
        save: async ({ password }) => {
            try {
                await withProof(() => accountStep(auth => auth.changePassword(password)))
            } catch (failure) {
                focusInput()
                throw failure
            }
        },
        onSaved: () => {
            // The form stays mounted after the close, and it must not keep the password
            reset()
            onChanged()
        },
    })
    return {
        control,
        error,
        isBusy,
        reset,
        inputRef,
        proofDialog,
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend) submit()
        },
    }
}
