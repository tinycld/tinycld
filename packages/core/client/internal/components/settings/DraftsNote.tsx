import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { draftsNote } from '@tinycld/core/client/internal/lib/members/handover'
import type { RemovalDrafts } from '@tinycld/core/client/internal/lib/members/use-removal-drafts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface DraftsNoteProps {
    isVisible: boolean
    count: RemovalDrafts
    testID: string
}

/** How many report drafts a delete removes, or that they are not counted. With none, it shows nothing. */
export function DraftsNote({ isVisible, count, testID }: DraftsNoteProps) {
    if (!isVisible) return null
    return (
        <View accessibilityLiveRegion="polite">
            <CountFailure
                isVisible={count.isFailed}
                onRetry={count.countAgain}
                testID={`${testID}-failure`}
            />
            <Counted drafts={count.drafts} testID={testID} />
        </View>
    )
}

function Counted({ drafts, testID }: { drafts: number | undefined; testID: string }) {
    const text = drafts === undefined ? null : draftsNote(drafts)
    if (text === null) return null
    return (
        <Text testID={testID} className="mb-3 text-sm font-semibold text-foreground">
            {text}
        </Text>
    )
}

interface CountFailureProps {
    isVisible: boolean
    onRetry: () => void
    testID: string
}

function CountFailure({ isVisible, onRetry, testID }: CountFailureProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View testID={testID} className="mb-3 gap-2">
            <Refusal message="The report drafts are not counted." />
            <View className="flex-row">
                <Button size="sm" variant="outline" className={touchTarget} onPress={onRetry}>
                    <ButtonText>Count again</ButtonText>
                </Button>
            </View>
        </View>
    )
}
