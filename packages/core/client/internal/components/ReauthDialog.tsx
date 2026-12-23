import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    RecoveryCodeInput,
    TotpCodeInput,
} from '@tinycld/core/client/internal/components/workspace/sign-in/CodeInputs'
import type { ProofHost } from '@tinycld/core/client/internal/lib/proof-host'
import { type SecondFactor, useProofForm } from '@tinycld/core/client/internal/lib/use-proof-form'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput } from '@tinycld/core/client/ui/form'
import { useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'

interface ReauthDialogProps {
    host: ProofHost
    onRestoreFocus?: () => void
}

/** The dialog of `useReauth`. */
export function ReauthDialog({ host, onRestoreFocus }: ReauthDialogProps) {
    const { id, isOpen } = useSyncExternalStore(host.subscribe, host.read, host.read)
    if (id === 0) return null
    return (
        <OpenedReauthDialog key={id} isOpen={isOpen} host={host} onRestoreFocus={onRestoreFocus} />
    )
}

function OpenedReauthDialog({
    isOpen,
    host,
    onRestoreFocus,
}: ReauthDialogProps & { isOpen: boolean }) {
    const form = useProofForm({ onProved: host.confirm })
    // The answer goes to the form, so the form stays until it comes
    const close = () => {
        if (form.isBusy) return
        form.reset()
        host.cancel()
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title="Confirm it is you"
            onRestoreFocus={onRestoreFocus}
        >
            <ProofForm isVisible={form.hasPassword} form={form} onClose={close} />
            <NoPassword isVisible={!form.hasPassword} onClose={close} />
        </Dialog>
    )
}

interface ProofFormProps {
    isVisible: boolean
    form: ReturnType<typeof useProofForm>
    onClose: () => void
}

function ProofForm({ isVisible, form, onClose }: ProofFormProps) {
    if (!isVisible) return null
    const { control, submit, isBusy, error, factor } = form
    return (
        <>
            <Dialog.Body>
                <Text className="text-sm text-muted-foreground">
                    This change needs a proof that you are the owner of the account.
                </Text>
                <Refusal message={error ?? undefined} />
                <View>
                    <TextInput
                        control={control}
                        name="password"
                        testID="reauth-password"
                        label="Your password"
                        inputRef={form.passwordRef}
                        secureTextEntry
                        autoFocus
                        autoCapitalize="none"
                        autoComplete="current-password"
                        textContentType="password"
                        onSubmitEditing={submit}
                    />
                    <SecondFactorInput form={form} />
                    <FactorSwitch
                        factor={factor}
                        onSwitch={form.switchFactor}
                        isDisabled={isBusy}
                    />
                </View>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={onClose} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Confirm"
                    onPress={submit}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="reauth-submit"
                />
            </Dialog.Footer>
        </>
    )
}

function SecondFactorInput({ form }: Pick<ProofFormProps, 'form'>) {
    const { control, submit, factor, isFactorFocused, codeRef } = form
    const props = { control, inputRef: codeRef, autoFocus: isFactorFocused, onSubmit: submit }
    if (factor === 'totp') return <TotpCodeInput {...props} />
    if (factor === 'recovery') return <RecoveryCodeInput {...props} />
    return null
}

interface FactorSwitchProps {
    factor: SecondFactor
    onSwitch: () => void
    isDisabled: boolean
}

function FactorSwitch({ factor, onSwitch, isDisabled }: FactorSwitchProps) {
    // 44 px for a finger
    const className = useBreakpoint() === 'mobile' ? 'min-h-11' : undefined
    if (factor === 'none') return null
    const label = factor === 'totp' ? 'Use a recovery code' : 'Use the authenticator app'
    return (
        <View className="flex-row">
            <Button
                testID="mfa-switch"
                variant="link"
                size="sm"
                className={`px-0 ${className ?? ''}`}
                onPress={onSwitch}
                isDisabled={isDisabled}
            >
                <ButtonText>{label}</ButtonText>
            </Button>
        </View>
    )
}

/**
 * The app signs in only with a password now, so no user comes here. The passkeys (lane 1a, Task 17) add their proof in this
 * place.
 */
function NoPassword({ isVisible, onClose }: { isVisible: boolean; onClose: () => void }) {
    if (!isVisible) return null
    return (
        <>
            <Dialog.Body>
                <Text testID="reauth-no-password" className="text-sm text-foreground">
                    Your account has no password, so you cannot confirm it here. Sign out and sign
                    in again. Then make this change at once: a new sign-in is a proof for some
                    minutes.
                </Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton label="Close" onPress={onClose} />
            </Dialog.Footer>
        </>
    )
}
