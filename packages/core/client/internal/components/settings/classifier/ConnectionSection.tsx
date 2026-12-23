import {
    statusText,
    verifyText,
} from '@tinycld/core/client/internal/components/settings/classifier/classifier-texts'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    useClassifierStatus,
    useVerifyClassifier,
} from '@tinycld/core/client/internal/lib/classifier/use-classifier-status'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

const KEY_COMMAND = 'ferrobase config secret set pkg.core.classifierApiKey --value-stdin'

const TITLE_COLORS = {
    good: 'text-foreground',
    neutral: 'text-foreground',
    problem: 'text-destructive',
}

/** The state of the key and of the provider. The key itself never comes to the client. */
export function ConnectionSection() {
    const { data: status, isError, refetch } = useClassifierStatus()
    const verify = useVerifyClassifier()
    const touchHeight = useCoarsePointer() ? 'min-h-11' : ''
    const canVerify = status?.hasKey === true && !verify.isPending
    return (
        <SettingsGroup title="Connection">
            <LoadFailure
                testID="classifier-status-failure"
                isVisible={isError && status === undefined}
                onRetry={() => void refetch()}
            />
            <View className="gap-4 p-4">
                <Status status={status} />
                <View className="gap-2">
                    <ServerActionButton
                        testID="classifier-verify"
                        variant="outline"
                        isDisabled={!canVerify}
                        onPress={() => verify.mutate()}
                        className={`self-start ${touchHeight}`}
                    >
                        <ButtonText>
                            {verify.isPending ? 'Verifying…' : 'Verify connection'}
                        </ButtonText>
                    </ServerActionButton>
                    <VerifyResult answer={verify.data} />
                    <Text className="text-xs text-muted-foreground">
                        This makes one small request to the provider, which costs money.
                    </Text>
                </View>
            </View>
        </SettingsGroup>
    )
}

function Status({ status }: { status: ReturnType<typeof useClassifierStatus>['data'] }) {
    if (status === undefined) return null
    const { tone, title, detail } = statusText(status)
    const isKeyWanted = !status.hasKey || status.available || status.state === 'auth_failed'
    return (
        <View className="gap-2">
            <View testID="classifier-status" accessibilityLiveRegion="polite" className="gap-1">
                <Text className={`text-base font-semibold ${TITLE_COLORS[tone]}`}>{title}</Text>
                <Text className="text-sm text-foreground">{detail}</Text>
            </View>
            <KeyCommand isVisible={isKeyWanted} />
        </View>
    )
}

/** Only the command: the server reads the key from its input, so the key is in no history of a shell. */
function KeyCommand({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text
            selectable
            testID="classifier-key-command"
            className="rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm text-foreground"
        >
            {KEY_COMMAND}
        </Text>
    )
}

function VerifyResult({ answer }: { answer: ReturnType<typeof useVerifyClassifier>['data'] }) {
    if (answer === undefined) return null
    return (
        <Text
            testID="classifier-verify-result"
            accessibilityLiveRegion="polite"
            className={`text-sm ${answer.ok ? 'text-foreground' : 'text-destructive'}`}
        >
            {verifyText(answer)}
        </Text>
    )
}
