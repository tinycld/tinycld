import { notificationBell } from '@tinycld/core/client/internal/lib/layer-opener'
import {
    unreadText,
    useUnreadCount,
} from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Bell } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

/** What a control that opens the list says and does. */
export function useNotificationBell() {
    const setOpen = useWorkspaceStore(s => s.setNotificationsOpen)
    const text = unreadText(useUnreadCount())
    return {
        text,
        label: text === '' ? 'Notifications' : `Notifications (${text} unread)`,
        open: () => setOpen(true),
    }
}

/** The bell of the rail. A phone has it in the More drawer. */
export function NotificationBell() {
    const color = useThemeColor('rail-text')
    const { text, label, open } = useNotificationBell()
    return (
        <Pressable
            ref={notificationBell}
            testID="notification-bell"
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={open}
            className="relative h-11 w-11 items-center justify-center rounded-xl"
        >
            <Bell size={22} color={color} />
            <View className="absolute right-0.5 top-0.5">
                <UnreadBadge text={text} />
            </View>
        </Pressable>
    )
}

/** The number of unread notifications. The control around it says the number to a screen reader. */
export function UnreadBadge({ text }: { text: string }) {
    if (text === '') return null
    return (
        <View className="h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1">
            <Text className="text-[10px] font-bold text-danger-foreground">{text}</Text>
        </View>
    )
}
