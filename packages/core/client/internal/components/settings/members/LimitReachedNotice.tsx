import type { useSeatUsage } from '@tinycld/core/client/lib/quota/use-seat-usage'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { UsersRound } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface LimitReachedNoticeProps {
    seats: ReturnType<typeof useSeatUsage>
}

/** Shows only while each seat is in use. */
export function LimitReachedNotice({ seats }: LimitReachedNoticeProps) {
    const warningColor = useThemeColor('warning')
    const { used, limit, isAtLimit } = seats
    if (!isAtLimit) return null
    return (
        <View
            testID="members-limit-reached"
            className="flex-row items-start gap-3 rounded-xl border border-border bg-surface p-3"
        >
            <View className="pt-0.5">
                <UsersRound size={16} color={warningColor} />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-semibold text-foreground">
                    {`User limit reached (${used} of ${limit})`}
                </Text>
                <Text className="text-sm text-muted-foreground">
                    You can still invite a guest: a guest uses no seat. To free a seat, disable or
                    remove a person.
                </Text>
            </View>
        </View>
    )
}
