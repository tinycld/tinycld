import { packages } from 'ferrobase:packages'
import { navigation } from '@ferrobase/client/packages'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import type { NotificationItem } from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { Bell, X } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

// The list is fixed in the build. Core has no icon in the rail, and a row can stay after its package is gone
const ICONS = new Map(navigation(packages).map(entry => [entry.package, getIcon(entry.icon)]))

/** The delivery of the notification failed. The server keeps no text of it. */
const LOST = 'A notification could not be delivered'

interface NotificationRowProps {
    item: NotificationItem
    dismissRef: Ref<ViewInstance>
    /** `href` is null for a notification that opens no page. */
    onOpen: (href: string | null) => void
    onDismiss: () => void
}

export function NotificationRow({ item, dismissRef, onOpen, onDismiss }: NotificationRowProps) {
    const color = useThemeColor('muted-foreground')
    const Icon = ICONS.get(item.package) ?? Bell
    const title = item.title || LOST
    const href = hrefOfNotification(item.path)
    const weight = item.is_read ? 'font-normal' : 'font-semibold'
    return (
        <View className="flex-row items-start gap-1 border-b border-border py-1">
            <Pressable
                testID="notification-row"
                accessibilityRole={href === null ? 'button' : 'link'}
                onPress={() => onOpen(href)}
                className="min-h-11 min-w-0 flex-1 flex-row items-start gap-3 rounded-md px-2 py-2 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
            >
                <View className="pt-0.5">
                    <Icon size={18} color={color} />
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                    <Text className={`text-sm text-foreground ${weight}`} numberOfLines={1}>
                        {title}
                    </Text>
                    <Body text={item.body} />
                    <Text className="text-xs text-muted-foreground">
                        {formatTimeAgo(item.created_at)}
                    </Text>
                </View>
                <UnreadDot isVisible={!item.is_read} />
            </Pressable>
            <RowAction ref={dismissRef} label={`Dismiss ${title}`} icon={X} onPress={onDismiss} />
        </View>
    )
}

function Body({ text }: { text: string | null }) {
    if (!text) return null
    return (
        <Text className="text-[13px] text-muted-foreground" numberOfLines={2}>
            {text}
        </Text>
    )
}

function UnreadDot({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View
            role="img"
            aria-label="Unread"
            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary"
        />
    )
}
