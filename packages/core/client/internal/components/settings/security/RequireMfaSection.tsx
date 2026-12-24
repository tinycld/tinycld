import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ProofConfirmDialog } from '@tinycld/core/client/internal/components/settings/security/ProofConfirmDialog'
import {
    useRefreshSecurity,
    useSecondFactor,
    useSignInSettings,
} from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import type { AccountStep } from '@tinycld/core/client/lib/auth'
import { Switch } from '@tinycld/core/client/ui/switch'
import { Text, View } from 'react-native'

const TITLE = 'Require two-step verification'

const TURN_ON_TEXT =
    'Each person with no authenticator app sets one up at the next sign-in. People who are signed in now stay signed in. Account passwords stop at once in mail, calendar and contacts apps: these need an app password.'

const TURN_OFF_TEXT =
    'People can then turn off their own two-step verification. A person who has it on keeps it.'

const REFUSALS = { forbidden: 'Only a person who manages the server can change this.' }

/** The dialog keeps its texts while it closes, so its kind is what the user asked for. */
const DIALOGS = {
    on: { title: TITLE, message: TURN_ON_TEXT, confirmLabel: 'Require it' },
    off: {
        title: 'Stop the requirement',
        message: TURN_OFF_TEXT,
        confirmLabel: 'Stop it',
        isDestructive: true,
    },
}

/** Only for a superuser: the server refuses the read and the change of each other person. */
export function RequireMfaSection() {
    const { data: settings, isError, refetch } = useSignInSettings()
    const { data: own } = useSecondFactor()
    const refresh = useRefreshSecurity()
    const { dialog, open, close } = useDialogs<'on' | 'off', never>('on')
    const isRequired = settings?.requireMfa === true
    return (
        <SettingsGroup title="Two-step verification">
            <View className="gap-2 p-4">
                <View className="min-h-11 flex-row items-center justify-between gap-4">
                    <Text className="flex-1 text-base text-foreground">{TITLE}</Text>
                    <Switch
                        testID="require-mfa-switch"
                        accessibilityLabel={TITLE}
                        value={isRequired}
                        isDisabled={settings === undefined}
                        // The server decides, so the switch moves only after its answer
                        onValueChange={next => open(next ? 'on' : 'off')}
                    />
                </View>
                <Text className="text-sm text-muted-foreground">
                    When it is on, each person needs an authenticator app to sign in, and nobody can
                    turn off their own two-step verification.
                </Text>
            </View>
            <LoadFailure
                testID="require-mfa-failure"
                isVisible={isError}
                onRetry={() => void refetch()}
            />
            <ProofConfirmDialog
                key={dialog.id}
                {...DIALOGS[dialog.kind]}
                isOpen={dialog.isOpen}
                onClose={close}
                confirmTestID="require-mfa-confirm"
                operation="settings.sign-in-security.require-mfa"
                change={async (step: AccountStep) => {
                    const requireMfa = dialog.kind === 'on'
                    await step(auth => auth.admin.updateSettings({ requireMfa }))
                    await refresh()
                }}
                texts={REFUSALS}
                onChanged={close}
            >
                <OwnFactorNote isVisible={dialog.kind === 'on' && own?.isEnrolled === false} />
            </ProofConfirmDialog>
        </SettingsGroup>
    )
}

function OwnFactorNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="require-mfa-own" className="mt-3 text-sm font-semibold text-foreground">
            You have no authenticator app. This applies to you too: your next sign-in asks you to
            set one up, so have your phone ready.
        </Text>
    )
}
