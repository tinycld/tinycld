import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { packageReturnHref } from '@tinycld/core/client/lib/org-routes'
import type { NavPackage } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useBehindLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { Ellipsis, type LucideIcon } from 'lucide-react-native'
import { router } from 'one'
import { Pressable, Text, View } from 'react-native'

/** The others are in the More drawer. */
export const MAX_VISIBLE_TABS = 4

/** The bar at the bottom of a phone: the first packages, and More. */
export function MobileTabBar({ isVisible }: { isVisible: boolean }) {
    const apps = useOpenApps()
    const isMoreOpen = useWorkspaceStore(s => s.isMoreOpen)
    const setMoreOpen = useWorkspaceStore(s => s.setMoreOpen)
    const { bottom, left, right } = useDeviceInsets()
    const behindLayer = useBehindLayer()
    if (!isVisible) return null

    const tabs = apps
        .slice(0, MAX_VISIBLE_TABS)
        .map(entry => <PackageTab key={entry.package} entry={entry} />)
    return (
        <View
            className="z-10 flex-row items-center border-t border-border bg-rail-background pt-2"
            // The background goes to each edge of the glass, and the tabs keep away from the notch
            style={{ paddingBottom: Math.max(4, bottom), paddingLeft: left, paddingRight: right }}
            {...behindLayer}
        >
            {tabs}
            <Tab
                testID="nav-more"
                label="More"
                Icon={Ellipsis}
                isActive={false}
                isExpanded={isMoreOpen}
                onPress={() => setMoreOpen(!isMoreOpen)}
            />
        </View>
    )
}

function PackageTab({ entry }: { entry: NavPackage }) {
    const isActive = useActivePackage() === entry.package
    const lastHref = useWorkspaceStore(s => s.lastPackageHref[entry.package])
    const setMoreOpen = useWorkspaceStore(s => s.setMoreOpen)
    const open = () => {
        setMoreOpen(false)
        router.navigate(packageReturnHref(entry.package, lastHref))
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
    onPress: () => void
}

function Tab({ testID, label, Icon, isActive, isExpanded, onPress }: TabProps) {
    const color = useThemeColor(isActive ? 'rail-active-text' : 'rail-text')
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            aria-current={isActive ? 'page' : undefined}
            aria-expanded={isExpanded}
            className="relative flex-1 items-center justify-center gap-1 py-1"
            onPress={onPress}
        >
            <ActiveMark isVisible={isActive} />
            <Icon size={22} color={color} />
            <Text numberOfLines={1} className="text-[10px] font-medium" style={{ color }}>
                {label}
            </Text>
        </Pressable>
    )
}

function ActiveMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <View className="absolute -top-1 h-[3px] w-6 rounded-sm bg-active-indicator" />
}
