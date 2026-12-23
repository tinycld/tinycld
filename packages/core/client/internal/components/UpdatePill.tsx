import { restartIntoUpdate } from '@tinycld/core/client/internal/lib/app-updates'
import type { UpdateNotice } from '@tinycld/core/client/internal/lib/update-notice'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { CircleArrowUp } from 'lucide-react-native'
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
            <RestartButton isVisible={notice.canRestart} />
        </View>
    )
}

function RestartButton({ isVisible }: { isVisible: boolean }) {
    const restart = useMutation({ mutationFn: restartIntoUpdate })
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            disabled={restart.isPending}
            hitSlop={12}
            onPress={() => restart.mutate()}
            testID="update-restart"
        >
            <Text className="text-xs font-semibold text-primary">Restart</Text>
        </Pressable>
    )
}
