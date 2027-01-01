import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { moreTab } from '@tinycld/core/client/internal/lib/layer-opener'
import {
    unreadText,
    useUnreadCount,
} from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { useOpenPackage } from '@tinycld/core/client/internal/lib/use-open-package'
import { packageReturnHref } from '@tinycld/core/client/lib/org-routes'
import type { NavPackage } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { Ellipsis, type LucideIcon } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

/** The others are in the More drawer. */
export const MAX_VISIBLE_TABS = 4

/** The bar at the bottom of a phone: the first packages, and More. */
export function MobileTabBar({ isVisible }: { isVisible: boolean }) {
    const apps = useOpenApps()
    const { bottom, left, right } = useDeviceInsets()
    // Here and not in each tab: React warns when one move of the navigation renders more than 10 subscribers
    const activePackage = useActivePackage()
    if (!isVisible) return null

    const tabs = apps
        .slice(0, MAX_VISIBLE_TABS)
        .map(entry => (
            <PackageTab
                key={entry.package}
                entry={entry}
                isActive={entry.package === activePackage}
            />
        ))
    return (
        <View
            className="flex-row items-center border-t border-border bg-rail-background pt-2"
            // The background goes to each edge of the glass, and the tabs keep away from the notch
            style={{ paddingBottom: Math.max(4, bottom), paddingLeft: left, paddingRight: right }}
        >
            {tabs}
            <MoreTab />
        </View>
    )
}

/** The bell is in the More drawer, so this tab has a mark for unread notifications. */
function MoreTab() {
    const isMoreOpen = useWorkspaceStore(s => s.isMoreOpen)
    const setMoreOpen = useWorkspaceStore(s => s.setMoreOpen)
    const unread = unreadText(useUnreadCount())
    const noun = unread === '1' ? 'notification' : 'notifications'
    return (
        <Tab
            ref={moreTab}
            testID="nav-more"
            label="More"
            accessibilityLabel={unread === '' ? 'More' : `More (${unread} unread ${noun})`}
            Icon={Ellipsis}
            isActive={false}
            hasMark={unread !== ''}
            isExpanded={isMoreOpen}
            onPress={() => setMoreOpen(!isMoreOpen)}
        />
    )
}

function PackageTab({ entry, isActive }: { entry: NavPackage; isActive: boolean }) {
    const lastHref = useWorkspaceStore(s => s.lastPackageHref[entry.package])
    const setMoreOpen = useWorkspaceStore(s => s.setMoreOpen)
    const openPackage = useOpenPackage()
    const open = () => {
        setMoreOpen(false)
        openPackage(packageReturnHref(entry.package, lastHref))
    }
    return (
        <Tab
            testID={`nav-${entry.package}`}
            label={entry.label}
            Icon={getIcon(entry.icon)}
            isActive={isActive}
            onPress={open}
        />
    )
}

interface TabProps {
    testID: string
    label: string
    Icon: LucideIcon
    isActive: boolean
    isExpanded?: boolean
    /** There is something new behind the tab. `accessibilityLabel` says what. */
    hasMark?: boolean
    accessibilityLabel?: string
    onPress: () => void
    ref?: Ref<ViewInstance>
}

function Tab(props: TabProps) {
    const { testID, label, Icon, isActive, isExpanded, hasMark = false, onPress, ref } = props
    const { accessibilityLabel = label } = props
    const color = useThemeColor(isActive ? 'rail-active-text' : 'rail-text')
    return (
        <Pressable
            ref={ref}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            aria-current={isActive ? 'page' : undefined}
            aria-expanded={isExpanded}
            className="relative flex-1 items-center justify-center gap-1 py-1"
            onPress={onPress}
        >
            <ActiveMark isVisible={isActive} />
            <View className="relative">
                <Icon size={22} color={color} />
                <NewMark isVisible={hasMark} />
            </View>
            <Text numberOfLines={1} className="text-[10px] font-medium" style={{ color }}>
                {label}
            </Text>
        </Pressable>
    )
}

function NewMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <View className="absolute -right-1 top-0 h-2 w-2 rounded-full bg-danger" />
}

function ActiveMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <View className="absolute -top-1 h-[3px] w-6 rounded-sm bg-active-indicator" />
}
