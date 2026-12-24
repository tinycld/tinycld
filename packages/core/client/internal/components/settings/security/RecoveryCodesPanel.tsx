import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { copyText } from '@tinycld/core/client/internal/lib/copy-text'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

type Props = {
    codes: string[]
    doneLabel: string
    onDone: () => void
    /** The main heading of that page takes the focus. */
    isOnOwnPage?: boolean
}

/**
 * Shows new recovery codes once. The server keeps only their hashes, so this
 * is the user's one chance to save them.
 */
export function RecoveryCodesPanel({ codes, doneLabel, onDone, isOnOwnPage = false }: Props) {
    const copy = useMutation({ mutationFn: () => copyText(codes.join('\n')) })
    const touchTarget = useTouchTarget()

    return (
        <View className="gap-3" testID="recovery-codes">
            <ContentHeading
                takesFocusOnMount={!isOnOwnPage}
                aria-level={isOnOwnPage ? 2 : 3}
                className="text-base font-semibold text-foreground"
            >
                Save your recovery codes
            </ContentHeading>
            <Text className="text-[13px] text-muted-foreground">
                If you lose your phone, each code signs you in one time. Keep them somewhere safe,
                such as a password manager. You will not see them again.
            </Text>
            <CodeGrid codes={codes} />
            <View className="flex-row flex-wrap gap-3">
                <Button
                    testID="recovery-codes-copy"
                    variant="outline"
                    className={touchTarget}
                    onPress={() => copy.mutate()}
                >
                    <ButtonText>{copy.isSuccess ? 'Copied' : 'Copy codes'}</ButtonText>
                </Button>
                <Button testID="recovery-codes-done" className={touchTarget} onPress={onDone}>
                    <ButtonText>{doneLabel}</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function CodeGrid({ codes }: { codes: string[] }) {
    const rows = codes.map(code => (
        <Text key={code} selectable className="w-1/2 py-1 font-mono text-sm text-foreground">
            {code}
        </Text>
    ))
    return (
        <View className="flex-row flex-wrap rounded-lg border border-border bg-surface p-3">
            {rows}
        </View>
    )
}
