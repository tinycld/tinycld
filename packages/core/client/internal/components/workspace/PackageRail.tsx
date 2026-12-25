import { OrgLogo } from '@tinycld/core/client/components/OrgLogo'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { railWidth } from '@tinycld/core/client/components/workspace/rail-width'
import { NotificationBell } from '@tinycld/core/client/internal/components/notifications/NotificationBell'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { UserMenu } from '@tinycld/core/client/internal/components/workspace/UserMenu'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { useOpenSearch } from '@tinycld/core/client/internal/lib/search/use-open-search'
import { usePanelStore } from '@tinycld/core/client/internal/lib/stores/panel-store'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { appHref, packageReturnHref } from '@tinycld/core/client/lib/org-routes'
import type { NavPackage } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useOrgInfo } from '@tinycld/core/client/lib/use-org-info'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import {
    Building2,
    HelpCircle,
    type LucideIcon,
    PanelLeftClose,
    PanelLeftOpen,
    Search,
    Settings,
} from 'lucide-react-native'
import type { Href } from 'one'
import { Pressable, ScrollView, View } from 'react-native'

/** The bar at the left of a wide window: the packages, the help, the settings and the user. */
export function PackageRail({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Rail />
}

function Rail() {
    const apps = useOpenApps()
    const { left, bottom } = useDeviceInsets()

    const items = apps.map(entry => <PackageRailItem key={entry.package} entry={entry} />)
    return (
        <ScrollView
            // It scrolls only when the window is too low for each item, such as a phone in landscape. The rail takes the
            // left inset itself, so that its background goes to the edge of the glass beside the notch.
            className="bg-rail-background"
            style={{ width: railWidth(left) }}
            contentContainerClassName="grow justify-between items-center pt-3"
            contentContainerStyle={{ paddingLeft: left, paddingBottom: Math.max(12, bottom) }}
            showsVerticalScrollIndicator={false}
            alwaysBounceVertical={false}
        >
            <View className="items-center gap-1">
                <HomeLink />
                <View className="my-2 h-px w-7 bg-rail-text opacity-20" />
                {items}
            </View>

            <View className="items-center gap-2">
                <SidebarToggle />
                <SearchButton />
                <NotificationBell />
                <RailLink testID="nav-help" label="Help" href={appHref('help')} Icon={HelpCircle} />
                <RailLink
                    testID="nav-settings"
                    label="Settings"
                    href={appHref('settings')}
                    Icon={Settings}
                />
                <UserMenu />
            </View>
        </ScrollView>
    )
}

function HomeLink() {
    const { org } = useOrgInfo()
    const color = useThemeColor('rail-text')
    return (
        <PressableLink
            href={appHref('')}
            testID="nav-home"
            accessibilityLabel="Organization home"
            className="h-11 w-11 items-center justify-center rounded-xl"
        >
            <OrgLogo org={org} size={32} fallback={<Building2 size={22} color={color} />} />
        </PressableLink>
    )
}

/** Without it, a sidebar that the user closed could not come back. */
function SidebarToggle() {
    const color = useThemeColor('rail-text')
    const hasSidebar = usePanelStore(s => s.hasSidebar)
    const isSidebarOpen = usePanelStore(s => s.isSidebarOpen)
    const toggleSidebar = usePanelStore(s => s.toggleSidebar)
    if (!hasSidebar) return null

    const Icon = isSidebarOpen ? PanelLeftClose : PanelLeftOpen
    return (
        <Pressable
            testID="nav-sidebar-toggle"
            onPress={toggleSidebar}
            className="h-11 w-11 items-center justify-center rounded-xl"
            accessibilityRole="button"
            accessibilityLabel={isSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
        >
            <Icon size={20} color={color} />
        </Pressable>
    )
}

/** A tablet with no keyboard has no / and no More drawer. */
function SearchButton() {
    const color = useThemeColor('rail-text')
    const { canSearch, openSearch } = useOpenSearch()
    if (!canSearch) return null
    return (
        <Pressable
            testID="nav-search"
            onPress={openSearch}
            className="h-11 w-11 items-center justify-center rounded-xl"
            accessibilityRole="button"
            accessibilityLabel="Search"
        >
            <Search size={22} color={color} />
        </Pressable>
    )
}

function PackageRailItem({ entry }: { entry: NavPackage }) {
    const isActive = useActivePackage() === entry.package
    const lastHref = useWorkspaceStore(s => s.lastPackageHref[entry.package])
    return (
        <View className="relative h-11 w-11 items-center justify-center">
            <ActiveMark isVisible={isActive} />
            <RailLink
                testID={`nav-${entry.package}`}
                label={entry.label}
                href={packageReturnHref(entry.package, lastHref)}
                Icon={getIcon(entry.icon)}
                isActive={isActive}
            />
        </View>
    )
}

function ActiveMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <View className="absolute -left-2.5 h-5 w-1 rounded-sm bg-active-indicator" />
}

interface RailLinkProps {
    testID: string
    label: string
    href: Href
    Icon: LucideIcon
    isActive?: boolean
}

function RailLink({ testID, label, href, Icon, isActive = false }: RailLinkProps) {
    const color = useThemeColor(isActive ? 'rail-active-text' : 'rail-text')
    const background = isActive ? 'bg-active-indicator/13' : ''
    return (
        <PressableLink
            href={href}
            testID={testID}
            accessibilityLabel={label}
            aria-current={isActive ? 'page' : undefined}
            className={`h-11 w-11 items-center justify-center rounded-xl ${background}`}
        >
            <Icon size={22} color={color} />
        </PressableLink>
    )
}
