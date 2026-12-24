import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { NotificationRow } from '@tinycld/core/client/internal/components/notifications/NotificationRow'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    type NotificationItem,
    useNewestNotifications,
    useNotificationMutations,
    useUnreadCount,
} from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Shortcut, useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Bell, X } from 'lucide-react-native'
import { type RefObject, useRef } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

const TITLE = 'Notifications'

const SHORTCUTS: Shortcut[] = [
    {
        id: 'core.notifications',
        keys: 'g n',
        scope: 'global',
        group: 'General',
        description: 'Open the notifications',
        run: () => useWorkspaceStore.getState().setNotificationsOpen(true),
    },
]

/** The list of the bell. The frame of the app mounts it one time, for the shortcut and for a write that is not done. */
export function NotificationDrawer() {
    useRegisterShortcuts(SHORTCUTS)
    // Here and not in the content: the answer can come when the list is closed
    const mutations = useNotificationMutations()
    const isOpen = useWorkspaceStore(s => s.isNotificationsOpen)
    const setOpen = useWorkspaceStore(s => s.setNotificationsOpen)
    const isPhone = useBreakpoint() === 'mobile'
    const props = { isOpen, mutations, onClose: () => setOpen(false) }
    return isPhone ? <PhoneSheet {...props} /> : <SidePanel {...props} />
}

interface ListProps {
    mutations: ReturnType<typeof useNotificationMutations>
    onClose: () => void
}

interface PanelProps extends ListProps {
    isOpen: boolean
}

function PhoneSheet({ isOpen, ...list }: PanelProps) {
    return (
        <Sheet isOpen={isOpen} onClose={list.onClose} label={TITLE} testID="notifications-sheet">
            <SheetList {...list} />
        </Sheet>
    )
}

function SheetList(props: ListProps) {
    const { header, content } = useNotificationList(props)
    return (
        <>
            <View className="px-3">
                <ListHeader {...header} />
            </View>
            <Sheet.Body contentClassName="px-3 pb-5">
                <ListContent {...content} />
            </Sheet.Body>
        </>
    )
}

function SidePanel({ isOpen, ...list }: PanelProps) {
    return (
        <Drawer isOpen={isOpen} onClose={list.onClose} anchor="right">
            <DrawerBackdrop />
            <DrawerContent aria-label={TITLE}>
                <DrawerList {...list} />
            </DrawerContent>
        </Drawer>
    )
}

function DrawerList(props: ListProps) {
    const { header, content } = useNotificationList(props)
    return (
        <>
            <ListHeader {...header} />
            <DrawerBody className="mt-2 flex-1">
                <ListContent {...content} />
            </DrawerBody>
        </>
    )
}

/** The rows, and where the focus goes when the button that has it goes away. */
function useNotificationList({ mutations, onClose }: ListProps) {
    const { rows, ...state } = useNewestNotifications()
    const unreadCount = useUnreadCount()
    const closeButton = useRef<ViewInstance>(null)
    const dismissButtons = useRef(new Map<string, ViewInstance>())
    const { markRead, dismiss, markAllRead } = mutations

    const open = (item: NotificationItem, href: string | null) => {
        if (!item.is_read) markRead.mutate(item.id)
        if (href === null) return
        // The page can be open already, and then no change of the page closes the list
        onClose()
        openPage(href)
    }
    const dismissRow = (item: NotificationItem) => {
        const index = rows.indexOf(item)
        const neighbour = rows[index + 1] ?? rows[index - 1]
        const next = neighbour && dismissButtons.current.get(neighbour.id)
        const target = next ?? closeButton.current
        target?.focus()
        dismiss.mutate(item.id)
    }
    const readAll = () => {
        const newest = rows[0]?.created_at
        if (newest === undefined) return
        closeButton.current?.focus()
        markAllRead.mutate(newest)
    }
    const canReadAll = rows.length > 0 && unreadCount > 0 && !markAllRead.isPending
    return {
        header: { closeButton, onClose, canReadAll, onReadAll: readAll },
        content: { rows, ...state, dismissButtons, onOpen: open, onDismiss: dismissRow },
    }
}

interface ListHeaderProps {
    closeButton: RefObject<ViewInstance | null>
    canReadAll: boolean
    onReadAll: () => void
    onClose: () => void
}

function ListHeader({ closeButton, canReadAll, onReadAll, onClose }: ListHeaderProps) {
    return (
        <View className="flex-row items-center gap-2 pl-2">
            <Text
                accessibilityRole="header"
                numberOfLines={1}
                className="min-w-0 flex-1 text-xl font-semibold text-foreground"
            >
                {TITLE}
            </Text>
            <ReadAllButton isVisible={canReadAll} onPress={onReadAll} />
            <RowAction ref={closeButton} label="Close notifications" icon={X} onPress={onClose} />
        </View>
    )
}

function ReadAllButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            onPress={onPress}
            className={`justify-center rounded-md px-2 py-1.5 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Text className="text-sm text-link">Mark all read</Text>
        </Pressable>
    )
}

interface ListContentProps {
    rows: NotificationItem[]
    isReady: boolean
    isError: boolean
    retry: () => Promise<void>
    dismissButtons: RefObject<Map<string, ViewInstance>>
    onOpen: (item: NotificationItem, href: string | null) => void
    onDismiss: (item: NotificationItem) => void
}

function ListContent(props: ListContentProps) {
    const { rows, isReady, isError, retry, dismissButtons, onOpen, onDismiss } = props
    if (!isReady) {
        return (
            <LoadingOrFailure
                testID="notifications-failure"
                text="The notifications did not load."
                isError={isError}
                onRetry={() => void retry()}
            />
        )
    }
    if (rows.length === 0) return <NoNotifications />
    const keepButton = (id: string) => (node: ViewInstance | null) => {
        if (node === null) dismissButtons.current.delete(id)
        else dismissButtons.current.set(id, node)
    }
    return rows.map(item => (
        <NotificationRow
            key={item.id}
            item={item}
            dismissRef={keepButton(item.id)}
            onOpen={href => onOpen(item, href)}
            onDismiss={() => onDismiss(item)}
        />
    ))
}

function NoNotifications() {
    const color = useThemeColor('muted-foreground')
    return (
        <View className="items-center gap-2 py-12">
            <Bell size={28} color={color} />
            <Text className="text-sm text-muted-foreground">No notifications</Text>
        </View>
    )
}
