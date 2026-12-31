import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ProofConfirmDialog } from '@tinycld/core/client/internal/components/settings/security/ProofConfirmDialog'
import {
    useRequireMfa,
    useSecondFactor,
} from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { SETTING_TEXTS } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import { lockTextOf } from '@tinycld/core/client/internal/lib/operator/setting-state'
import {
    useOperatorWrite,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { Switch } from '@tinycld/core/client/ui/switch'
import { Text, View } from 'react-native'

const TITLE = 'Require two-step verification'

const TURN_ON_TEXT =
    'Each person with no authenticator app sets one up at the next sign-in. People who are signed in now stay signed in. Account passwords stop at once in mail, calendar and contacts apps: these need an app password.'

const TURN_OFF_TEXT =
    'People can then turn off their own two-step verification. A person who has it on keeps it.'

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

/** Only for the operator group `mfa`: the server refuses the read and the change of each other person. */
export function RequireMfaSection() {
    const { data: setting, isError, refetch } = useRequireMfa()
    const { data: own } = useSecondFactor()
    const write = useOperatorWrite()
    const refresh = useRefreshOperator()
    const { dialog, open, close } = useDialogs<'on' | 'off', never>('on')
    const isRequired = setting?.requireMfa === true
    return (
        <SettingsGroup title="Two-step verification">
            <View className="gap-2 p-4">
                <View className="min-h-11 flex-row items-center justify-between gap-4">
                    <Text className="flex-1 text-base text-foreground">{TITLE}</Text>
                    <Switch
                        testID="require-mfa-switch"
                        accessibilityLabel={TITLE}
                        value={isRequired}
                        isDisabled={setting?.state !== 'writable'}
                        // The server decides, so the switch moves only after its answer
                        onValueChange={next => open(next ? 'on' : 'off')}
                    />
                </View>
                <Text className="text-sm text-muted-foreground">
                    When it is on, each person needs an authenticator app to sign in, and nobody can
                    turn off their own two-step verification.
                </Text>
                <LockNote state={setting?.state} />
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
                change={async () => {
                    const requireMfa = dialog.kind === 'on'
                    try {
                        await write(operator => operator.setRequireMfa(requireMfa))
                    } finally {
                        // Also after a refusal, which can say that the value is fixed now
                        await refresh()
                    }
                }}
                texts={SETTING_TEXTS}
                onChanged={close}
            >
                <OwnFactorNote isVisible={dialog.kind === 'on' && own?.isEnrolled === false} />
            </ProofConfirmDialog>
        </SettingsGroup>
    )
}

function LockNote({ state }: { state: 'writable' | 'fixed' | undefined }) {
    const text = state === undefined ? null : lockTextOf(state)
    if (text === null) return null
    return (
        <Text testID="require-mfa-lock" className="text-sm text-foreground">
            {text}
        </Text>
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
