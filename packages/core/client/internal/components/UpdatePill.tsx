import { restartIntoUpdate, tryUpdateAgain } from '@tinycld/core/client/internal/lib/app-updates'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import type { UpdateNotice } from '@tinycld/core/client/internal/lib/update-notice'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { CircleArrowUp, X } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

/**
 * The notice about the updates of the native app. It is wider than the one of the connection, so its text can wrap. It can
 * stay for hours, so its margins keep the back control and the actions of a page header free.
 */
export function UpdatePill({ notice }: { notice: UpdateNotice | null }) {
    const iconColor = useThemeColor('warning')
    if (notice === null) return null
    return (
        <View
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID="update-notice"
            className="mx-9 max-w-[480px] flex-row items-center gap-2 rounded-2xl border border-border bg-background px-3 py-1.5 shadow-sm"
        >
            <CircleArrowUp size={14} color={iconColor} />
            <Text className="shrink text-xs font-medium text-foreground">{notice.text}</Text>
            <RestartButton isVisible={notice.action === 'restart'} />
            <TryAgainButton isVisible={notice.action === 'try-again'} />
            <CloseButton isVisible={notice.canClose} />
        </View>
    )
}

function RestartButton({ isVisible }: { isVisible: boolean }) {
    const restart = useMutation({ mutationFn: restartIntoUpdate })
    if (!isVisible) return null
    return (
        <TextButton
            testID="update-restart"
            label="Restart"
            isDisabled={restart.isPending}
            onPress={() => restart.mutate()}
        />
    )
}

function TryAgainButton({ isVisible }: { isVisible: boolean }) {
    const retry = useMutation({ mutationFn: tryUpdateAgain })
    // A check hides the button, but the user who pressed it must see that it works
    if (!isVisible && !retry.isPending) return null
    return (
        <TextButton
            testID="update-try-again"
            label={retry.isPending ? 'Checking…' : 'Try again'}
            isDisabled={retry.isPending}
            onPress={() => retry.mutate()}
        />
    )
}

function CloseButton({ isVisible }: { isVisible: boolean }) {
    const closeNotice = useUpdateStateStore(s => s.closeNotice)
    const iconColor = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close the notice"
            hitSlop={12}
            onPress={closeNotice}
            testID="update-close"
        >
            <X size={14} color={iconColor} />
        </Pressable>
    )
}

interface TextButtonProps {
    testID: string
    label: string
    isDisabled: boolean
    onPress: () => void
}

function TextButton({ testID, label, isDisabled, onPress }: TextButtonProps) {
    return (
        <Pressable
            accessibilityRole="button"
            disabled={isDisabled}
            hitSlop={12}
            onPress={onPress}
            testID={testID}
        >
            <Text className="text-xs font-semibold text-primary">{label}</Text>
        </Pressable>
    )
}
