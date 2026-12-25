import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { NotificationRow } from '@tinycld/core/client/internal/components/notifications/NotificationRow'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { UnavailableReason } from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { ThisPhonePrompt } from '@tinycld/core/client/internal/components/settings/notifications/ThisPhone'
import { focusNotificationOpener } from '@tinycld/core/client/internal/lib/layer-opener'
import {
    type NotificationItem,
    useNewestNotifications,
    useNotificationMutations,
    useUnreadCount,
} from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { type Shortcut, useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Bell, X } from 'lucide-react-native'
import { type RefObject, useRef } from 'react'
import { Platform, Pressable, Text, View, type ViewInstance } from 'react-native'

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
    // After a row that opens a page, the heading of that page takes the cursor, and not the bell
    const isLeaving = useRef(false)
    const restore = () => {
        if (!isLeaving.current) focusNotificationOpener()
        isLeaving.current = false
    }
    const props = {
        isOpen,
        mutations,
        onClose: () => setOpen(false),
        onLeave: () => {
            isLeaving.current = true
            setOpen(false)
        },
        onRestoreFocus: Platform.OS === 'web' ? undefined : restore,
    }
    return isPhone ? <PhoneSheet {...props} /> : <SidePanel {...props} />
}

interface ListProps {
    mutations: ReturnType<typeof useNotificationMutations>
    onClose: () => void
    /** Closes for a row that opens a page. */
    onLeave: () => void
}

interface PanelProps extends ListProps {
    isOpen: boolean
    onRestoreFocus: (() => void) | undefined
}

function PhoneSheet({ isOpen, onRestoreFocus, ...list }: PanelProps) {
    return (
        <Sheet
            isOpen={isOpen}
            onClose={list.onClose}
            onRestoreFocus={onRestoreFocus}
            label={TITLE}
            testID="notifications-sheet"
        >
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
                <ThisPhonePrompt />
                <ListContent {...content} />
            </Sheet.Body>
        </>
    )
}

function SidePanel({ isOpen, onRestoreFocus, ...list }: PanelProps) {
    return (
        <Drawer
            isOpen={isOpen}
            onClose={list.onClose}
            onRestoreFocus={onRestoreFocus}
            anchor="right"
        >
            <DrawerBackdrop hasOwnClose />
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
                <ThisPhonePrompt />
                <ListContent {...content} />
            </DrawerBody>
        </>
    )
}

/** The rows, and where the focus goes when the button that has it goes away. */
function useNotificationList({ mutations, onClose, onLeave }: ListProps) {
    const { rows, ...state } = useNewestNotifications()
    const unreadCount = useUnreadCount()
    const closeButton = useRef<ViewInstance>(null)
    const dismissButtons = useRef(new Map<string, ViewInstance>())
    const { markRead, dismiss, markAllRead } = mutations
    const changes = useServerActionState()

    const read = (item: NotificationItem) => {
        // With no network the page still opens, and the row stays unread
        if (!item.is_read && !changes.isDisabled) markRead.mutate(item.id)
    }
    const open = (item: NotificationItem) => {
        read(item)
        // The page can be open already, and then no change of the page closes the list
        onLeave()
    }
    const dismissRow = (item: NotificationItem) => {
        const index = rows.indexOf(item)
        const neighbour = rows[index + 1] ?? rows[index - 1]
        const next = neighbour && dismissButtons.current.get(neighbour.id)
        const target = next ?? closeButton.current
        if (target) moveFocus(target)
        dismiss.mutate(item.id)
    }
    const readAll = () => {
        const newest = rows[0]?.created_at
        if (newest === undefined) return
        if (closeButton.current) moveFocus(closeButton.current)
        markAllRead.mutate(newest)
    }
    const hasRows = rows.length > 0
    const canReadAll = hasRows && unreadCount > 0 && !markAllRead.isPending
    return {
        header: { closeButton, onClose, hasRows, canReadAll, changes, onReadAll: readAll },
        content: {
            rows,
            ...state,
            changes,
            dismissButtons,
            onRead: read,
            onOpen: open,
            onDismiss: dismissRow,
        },
    }
}

/** If the server can take a change now, and why not. */
type Changes = ReturnType<typeof useServerActionState>

interface ListHeaderProps {
    closeButton: RefObject<ViewInstance | null>
    hasRows: boolean
    canReadAll: boolean
    changes: Changes
    onReadAll: () => void
    onClose: () => void
}

function ListHeader(props: ListHeaderProps) {
    const { closeButton, hasRows, canReadAll, changes, onReadAll, onClose } = props
    return (
        <View className="pl-2">
            <View className="flex-row items-center gap-2">
                <Text
                    accessibilityRole="header"
                    numberOfLines={1}
                    className="min-w-0 flex-1 text-xl font-semibold text-foreground"
                >
                    {TITLE}
                </Text>
                <ReadAllButton isVisible={canReadAll} changes={changes} onPress={onReadAll} />
                <RowAction
                    ref={closeButton}
                    label="Close notifications"
                    icon={X}
                    onPress={onClose}
                />
            </View>
            <UnavailableReason
                testID="notifications-unavailable"
                text={hasRows ? changes.accessibilityHint : undefined}
            />
        </View>
    )
}

interface ReadAllButtonProps {
    isVisible: boolean
    changes: Changes
    onPress: () => void
}

function ReadAllButton({ isVisible, changes, onPress }: ReadAllButtonProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    const { isDisabled, accessibilityHint } = changes
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityHint={accessibilityHint}
            disabled={isDisabled}
            onPress={onPress}
            className={`justify-center rounded-md px-2 py-1.5 ${touchTarget} ${isDisabled ? 'opacity-40' : ''} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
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
    changes: Changes
    dismissButtons: RefObject<Map<string, ViewInstance>>
    onRead: (item: NotificationItem) => void
    onOpen: (item: NotificationItem) => void
    onDismiss: (item: NotificationItem) => void
}

function ListContent(props: ListContentProps) {
    const { rows, isReady, isError, retry, changes, dismissButtons } = props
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
            changes={changes}
            onRead={() => props.onRead(item)}
            onOpen={() => props.onOpen(item)}
            onDismiss={() => props.onDismiss(item)}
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
