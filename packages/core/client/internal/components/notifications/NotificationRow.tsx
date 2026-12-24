import { packages } from 'ferrobase:packages'
import { navigation } from '@ferrobase/client/packages'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import type { NotificationItem } from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { Bell, X } from 'lucide-react-native'
import type { ReactNode, Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

// The list is fixed in the build. Core has no icon in the rail, and a row can stay after its package is gone
const ICONS = new Map(navigation(packages).map(entry => [entry.package, getIcon(entry.icon)]))

/** The delivery of the notification failed. The server keeps no text of it. */
const LOST = 'A notification could not be delivered'

interface NotificationRowProps {
    item: NotificationItem
    dismissRef: Ref<ViewInstance>
    /** If the server can take a change now, and why not. */
    changes: { isDisabled: boolean; accessibilityHint: string | undefined }
    onRead: () => void
    /** The page of the notification opens. */
    onOpen: () => void
    onDismiss: () => void
}

export function NotificationRow(props: NotificationRowProps) {
    const { item, dismissRef, changes, onDismiss } = props
    return (
        <View className="flex-row items-start gap-1 border-b border-border py-1">
            <RowButton {...props}>
                <RowText item={item} />
            </RowButton>
            <RowAction
                ref={dismissRef}
                label={`Dismiss ${titleOf(item)}`}
                icon={X}
                onPress={onDismiss}
                {...changes}
            />
        </View>
    )
}

const titleOf = (item: NotificationItem) => item.title || LOST

type RowButtonProps = Pick<NotificationRowProps, 'item' | 'changes' | 'onRead' | 'onOpen'> & {
    children: ReactNode
}

/** A link to the page of the notification. Without a page, a press only marks it as read. */
function RowButton({ item, changes, onRead, onOpen, children }: RowButtonProps) {
    const href = hrefOfNotification(item.path)
    const look = {
        testID: 'notification-row',
        className:
            'min-h-11 min-w-0 flex-1 flex-row items-start gap-3 rounded-md px-2 py-2 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring',
    }
    if (href !== null) {
        return (
            <PressableLink {...look} href={href} onOpen={onOpen}>
                {children}
            </PressableLink>
        )
    }
    return (
        <Pressable
            {...look}
            accessibilityRole="button"
            accessibilityHint={changes.accessibilityHint}
            disabled={changes.isDisabled}
            onPress={onRead}
        >
            {children}
        </Pressable>
    )
}

function RowText({ item }: { item: NotificationItem }) {
    const color = useThemeColor('muted-foreground')
    const Icon = ICONS.get(item.package) ?? Bell
    const weight = item.is_read ? 'font-normal' : 'font-semibold'
    return (
        <>
            <View className="pt-0.5">
                <Icon size={18} color={color} />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className={`text-sm text-foreground ${weight}`} numberOfLines={1}>
                    {titleOf(item)}
                </Text>
                <Body text={item.body} />
                <Text className="text-xs text-muted-foreground">
                    {formatTimeAgo(item.created_at)}
                </Text>
            </View>
            <UnreadDot isVisible={!item.is_read} />
        </>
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
