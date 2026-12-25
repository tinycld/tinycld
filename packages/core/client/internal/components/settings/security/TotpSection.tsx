import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ProofConfirmDialog } from '@tinycld/core/client/internal/components/settings/security/ProofConfirmDialog'
import { RecoveryCodesPanel } from '@tinycld/core/client/internal/components/settings/security/RecoveryCodesPanel'
import { TotpSetupPanel } from '@tinycld/core/client/internal/components/settings/security/TotpSetupPanel'
import { useTotp } from '@tinycld/core/client/internal/components/settings/security/use-totp'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { useLayoutEffect, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

const REQUIRED_TEXT =
    'Your organization requires two-step verification, so you cannot turn it off. For a new phone, ask an owner or an admin to reset it.'

// For a rule that is newer than the page
const DISABLE_REFUSALS = { mfa_required: REQUIRED_TEXT }

const DISABLE_TEXT =
    'A sign-in then asks only for your password. The recovery codes stop at once. App passwords continue to work.'

const REGENERATE_TEXT =
    'Your old recovery codes stop at once. The new ones show one time, so be ready to save them.'

const REGENERATE_LOST =
    'The answer of the server did not arrive, so your old recovery codes may have stopped. Make new codes again.'

const REGENERATE_REFUSALS = { offline: REGENERATE_LOST, invalid_message: REGENERATE_LOST }

/** The second factor of the own account. */
export function TotpSection() {
    const totp = useTotp()
    const section = useRef<ViewInstance>(null)
    // Each step takes away the button that had the focus
    const focusSection = () => {
        if (section.current) moveFocus(section.current)
    }
    // The dialog can call the function of an earlier render, so the function reads the state of now
    const hasCodes = useRef(false)
    useLayoutEffect(() => {
        hasCodes.current = totp.codes !== null
    }, [totp.codes])
    // The heading of new codes takes the focus itself
    const focusAfterNewCodes = () => {
        if (!hasCodes.current) focusSection()
    }
    const cancel = () => {
        totp.cancel()
        focusSection()
    }
    const hideCodes = () => {
        totp.hide()
        focusSection()
    }
    return (
        <SettingsGroup title="Authenticator app">
            <View
                ref={section}
                // Native drops a plain view, and the cursor of a screen reader needs one. Not `accessible`: that would
                // group the parts of the section
                collapsable={false}
                tabIndex={-1}
                accessibilityLabel="Authenticator app"
                className="gap-3 p-4 web:outline-none"
            >
                <Text className="text-sm text-muted-foreground">
                    Two-step verification: after your password, the sign-in asks for a 6-digit code
                    from an app on your phone.
                </Text>
                <FormMessage testID="totp-message" text={totp.message} />
                <OffView isVisible={totp.isOff} onStart={totp.start} />
                <SetupView setup={totp.setup} onConfirm={totp.confirm} onCancel={cancel} />
                <CodesView codes={totp.codes} onDone={hideCodes} />
                <OnView
                    isVisible={totp.isOn}
                    isRequired={totp.isRequired}
                    codesLeft={totp.codesLeft}
                    onRegenerate={() => totp.openDialog('regenerate')}
                    onDisable={() => totp.openDialog('disable')}
                />
            </View>
            <LoadFailure testID="totp-failure" isVisible={totp.isError} onRetry={totp.retry} />
            {totp.proofDialog}
            <ProofConfirmDialog
                key={`disable-${totp.dialog.id}`}
                isOpen={totp.dialog.isOpen && totp.dialog.kind === 'disable'}
                onClose={totp.closeDialog}
                title="Turn off two-step verification"
                message={DISABLE_TEXT}
                confirmLabel="Turn off"
                confirmTestID="totp-disable-confirm"
                isDestructive
                operation="settings.security.disable-totp"
                change={totp.disable}
                texts={DISABLE_REFUSALS}
                onChanged={totp.onChanged}
                onRestoreFocus={focusSection}
            />
            <ProofConfirmDialog
                key={`regenerate-${totp.dialog.id}`}
                isOpen={totp.dialog.isOpen && totp.dialog.kind === 'regenerate'}
                onClose={totp.closeDialog}
                title="New recovery codes"
                message={REGENERATE_TEXT}
                confirmLabel="Make new codes"
                confirmTestID="totp-regenerate-confirm"
                operation="settings.security.new-recovery-codes"
                change={totp.regenerate}
                texts={REGENERATE_REFUSALS}
                onChanged={totp.onChanged}
                onRestoreFocus={focusAfterNewCodes}
            />
        </SettingsGroup>
    )
}

function OffView({ isVisible, onStart }: { isVisible: boolean; onStart: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View className="flex-row">
            <ServerActionButton
                testID="totp-start"
                size="sm"
                className={touchTarget}
                onPress={onStart}
            >
                <ButtonText>Set up an authenticator app</ButtonText>
            </ServerActionButton>
        </View>
    )
}

interface SetupViewProps {
    setup: ReturnType<typeof useTotp>['setup']
    onConfirm: (code: string) => Promise<void>
    onCancel: () => void
}

function SetupView({ setup, onConfirm, onCancel }: SetupViewProps) {
    const touchTarget = useTouchTarget()
    if (setup === null) return null
    return (
        <View className="gap-3">
            {/* The button that the user pressed is gone */}
            <ContentHeading aria-level={3} className="text-base font-semibold text-foreground">
                Set up an authenticator app
            </ContentHeading>
            <TotpSetupPanel setup={setup} onConfirm={onConfirm} isReusable />
            <View className="flex-row justify-center">
                <Button
                    testID="totp-cancel"
                    variant="outline"
                    size="sm"
                    className={touchTarget}
                    onPress={onCancel}
                >
                    <ButtonText>Cancel</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function CodesView({ codes, onDone }: { codes: string[] | null; onDone: () => void }) {
    if (codes === null) return null
    return <RecoveryCodesPanel codes={codes} doneLabel="I saved my codes" onDone={onDone} />
}

interface OnViewProps {
    isVisible: boolean
    isRequired: boolean
    codesLeft: number
    onRegenerate: () => void
    onDisable: () => void
}

const codesText = (count: number) => (count === 1 ? '1 recovery code' : `${count} recovery codes`)

function OnView({ isVisible, isRequired, codesLeft, onRegenerate, onDisable }: OnViewProps) {
    const className = useTouchTarget()
    if (!isVisible) return null
    return (
        <View className="gap-3">
            <Text testID="totp-on" className="text-base text-foreground">
                {`On. You have ${codesText(codesLeft)} left.`}
            </Text>
            <View className="flex-row flex-wrap gap-2">
                <Button
                    testID="totp-regenerate"
                    variant="outline"
                    size="sm"
                    className={className}
                    onPress={onRegenerate}
                >
                    <ButtonText>New recovery codes</ButtonText>
                </Button>
                <DisableButton isVisible={!isRequired} onPress={onDisable} />
            </View>
            <RequiredNote isVisible={isRequired} />
        </View>
    )
}

function DisableButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const className = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            testID="totp-disable"
            variant="outline"
            size="sm"
            className={className}
            onPress={onPress}
        >
            <ButtonText className="text-danger">Turn off</ButtonText>
        </Button>
    )
}

/** In place of the button: the proof for a turn-off can cost a recovery code, and the server would refuse it. */
function RequiredNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="totp-required" className="text-sm text-muted-foreground">
            {REQUIRED_TEXT}
        </Text>
    )
}
