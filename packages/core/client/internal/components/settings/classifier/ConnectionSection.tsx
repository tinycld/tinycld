import {
    statusText,
    verifyText,
} from '@tinycld/core/client/internal/components/settings/classifier/classifier-texts'
import {
    CLASSIFIER_KEY_FIELDS,
    useClassifierKey,
} from '@tinycld/core/client/internal/components/settings/classifier/use-classifier-key'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ServerSettingsForm } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsForm'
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
    const key = useClassifierKey()
    const verify = useVerifyClassifier()
    const touchHeight = useCoarsePointer() ? 'min-h-11' : ''
    const canVerify = status?.hasKey === true && !verify.isPending
    return (
        <SettingsGroup title="Connection">
            <LoadFailure
                testID="classifier-status-failure"
                isVisible={isError}
                onRetry={() => void refetch()}
            />
            <View className="p-4">
                {/* After an error, the old state can be wrong */}
                <Status status={isError ? undefined : status} way={key.way} />
                <KeyInputs
                    access={key}
                    // A refetch of the status, since the server can use the key at once
                    onSettled={() => void refetch()}
                />
                <View>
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
                    <View testID="classifier-verify-result" accessibilityLiveRegion="polite">
                        <VerifyResult answer={verify.data} />
                    </View>
                    <Text className="mt-2 text-xs text-muted-foreground">
                        This makes one small request to the provider, which costs money.
                    </Text>
                </View>
            </View>
        </SettingsGroup>
    )
}

interface StatusProps {
    status: ReturnType<typeof useClassifierStatus>['data']
    way: ReturnType<typeof useClassifierKey>['way']
}

// A screen reader says only a change of a live region that is on the page already. So the region is there from the start,
// also with no text, and only its content has margins. The region of the result of a check is the same.
function Status({ status, way }: StatusProps) {
    const isKeyWanted =
        status !== undefined &&
        (!status.hasKey || status.available || status.state === 'auth_failed')
    return (
        <>
            <View testID="classifier-status" accessibilityLiveRegion="polite">
                <StatusText status={status} way={way} />
            </View>
            <KeyCommand isVisible={isKeyWanted && way === 'command'} />
        </>
    )
}

interface KeyInputsProps {
    access: ReturnType<typeof useClassifierKey>
    onSettled: () => void
}

function KeyInputs({ access, onSettled }: KeyInputsProps) {
    if (access.way !== 'form' && access.way !== 'fixed') return null
    return (
        <View className="mb-4">
            <ServerSettingsForm
                name="classifier-key"
                fields={CLASSIFIER_KEY_FIELDS}
                entries={access.entries}
                readAt={access.readAt}
                onSettled={onSettled}
            />
        </View>
    )
}

function StatusText({ status, way }: StatusProps) {
    if (status === undefined) return null
    const { tone, title, detail } = statusText(status, way)
    return (
        <View className="mb-4 gap-1">
            <Text className={`text-base font-semibold ${TITLE_COLORS[tone]}`}>{title}</Text>
            <Text className="text-sm text-foreground">{detail}</Text>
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
            className="-mt-2 mb-4 rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm text-foreground"
        >
            {KEY_COMMAND}
        </Text>
    )
}

function VerifyResult({ answer }: { answer: ReturnType<typeof useVerifyClassifier>['data'] }) {
    if (answer === undefined) return null
    return (
        <Text className={`mt-2 text-sm ${answer.ok ? 'text-foreground' : 'text-destructive'}`}>
            {verifyText(answer)}
        </Text>
    )
}
