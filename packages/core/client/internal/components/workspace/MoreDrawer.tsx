import { OrgLogo } from '@tinycld/core/client/components/OrgLogo'
import {
    UnreadBadge,
    useNotificationBell,
} from '@tinycld/core/client/internal/components/notifications/NotificationBell'
import { CurrentUserAvatar } from '@tinycld/core/client/internal/components/workspace/CurrentUserAvatar'
import {
    DrawerDivider,
    DrawerRow,
} from '@tinycld/core/client/internal/components/workspace/DrawerRow'
import { MAX_VISIBLE_TABS } from '@tinycld/core/client/internal/components/workspace/MobileTabBar'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { ServersDrawerSection } from '@tinycld/core/client/internal/components/workspace/ServersDrawerSection'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { useOpenSearch } from '@tinycld/core/client/internal/lib/search/use-open-search'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { useOpenPackage } from '@tinycld/core/client/internal/lib/use-open-package'
import { useShownUser } from '@tinycld/core/client/internal/lib/use-shown-user'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref, packageReturnHref } from '@tinycld/core/client/lib/org-routes'
import type { NavPackage } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useOrgInfo } from '@tinycld/core/client/lib/use-org-info'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Bell, HelpCircle, LogOut, Search, Settings, X } from 'lucide-react-native'
import { Pressable, ScrollView, Text, View } from 'react-native'

/** What a phone has no tab for: the help, the settings, the servers, the sign-out and the packages after the first ones. */
export function MoreDrawer() {
    const isOpen = useWorkspaceStore(s => s.isMoreOpen)
    const setMoreOpen = useWorkspaceStore(s => s.setMoreOpen)
    const { logout } = useAuth()
    const close = () => setMoreOpen(false)
    const closeAnd = (action: () => void) => {
        close()
        action()
    }

    return (
        <Sheet
            isOpen={isOpen}
            onClose={close}
            label="More"
            hasOwnClose
            surface="rail-background"
            testID="more-drawer"
        >
            <DrawerHeader onClose={close} />
            <DrawerOrg />
            {/* A sheet has a maximum height and does not scroll by itself: ten servers would cut off the sign-out */}
            <ScrollView
                contentContainerClassName="px-2 pb-4"
                showsVerticalScrollIndicator={false}
                bounces={false}
            >
                <SearchRow onNavigate={closeAnd} />
                <NotificationsRow onNavigate={closeAnd} />
                <DrawerRow
                    testID="nav-help"
                    label="Help"
                    Icon={HelpCircle}
                    onPress={() => closeAnd(() => openPage(appHref('help')))}
                />
                <DrawerRow
                    label="Settings"
                    Icon={Settings}
                    onPress={() => closeAnd(() => openPage(appHref('settings')))}
                />
                <ServersDrawerSection onNavigate={closeAnd} />
                <DrawerDivider />
                <DrawerRow label="Sign out" Icon={LogOut} onPress={() => closeAnd(logout)} />
                <OverflowPackages onNavigate={closeAnd} />
            </ScrollView>
        </Sheet>
    )
}

function DrawerHeader({ onClose }: { onClose: () => void }) {
    const user = useShownUser()
    const textColor = useThemeColor('rail-text')
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-row items-center gap-3 px-5 pb-3">
            <View aria-hidden>
                <CurrentUserAvatar size={36} />
            </View>
            <View className="min-w-0 flex-1">
                <Text className="text-[17px] font-semibold text-rail-active-text">{user.name}</Text>
                <Text numberOfLines={1} className="text-xs text-rail-text">
                    {user.email}
                </Text>
            </View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close menu"
                onPress={onClose}
                className={`items-center justify-center ${touchTarget}`}
            >
                <X size={20} color={textColor} />
            </Pressable>
        </View>
    )
}

/** A phone has no rail, so only this tells whose server the user is on. */
function DrawerOrg() {
    const { org } = useOrgInfo()
    if (org === null) return null
    return (
        <View className="flex-row items-center gap-3 px-5 pb-3">
            {/* As wide as the avatar above, so that the two texts begin at one line. The text is the name of the logo. */}
            <View className="w-9 items-center" aria-hidden={org.name !== ''}>
                <OrgLogo org={org} size={28} />
            </View>
            <Text numberOfLines={1} className="flex-1 text-sm font-medium text-rail-text">
                {org.name}
            </Text>
        </View>
    )
}

interface OverflowProps {
    onNavigate: (action: () => void) => void
}

function SearchRow({ onNavigate }: OverflowProps) {
    const { canSearch, openSearch } = useOpenSearch()
    if (!canSearch) return null
    return (
        <DrawerRow
            testID="nav-search"
            label="Search"
            Icon={Search}
            onPress={() => onNavigate(openSearch)}
        />
    )
}

function NotificationsRow({ onNavigate }: OverflowProps) {
    const { text, label, open } = useNotificationBell()
    return (
        <DrawerRow
            testID="notification-bell"
            label="Notifications"
            accessibilityLabel={label}
            Icon={Bell}
            onPress={() => onNavigate(open)}
        >
            <UnreadBadge text={text} />
        </DrawerRow>
    )
}

function OverflowPackages({ onNavigate }: OverflowProps) {
    const entries = useOpenApps().slice(MAX_VISIBLE_TABS)
    // Here and not in each row, as in the tab bar
    const activePackage = useActivePackage()
    if (entries.length === 0) return null
    const rows = entries.map(entry => (
        <PackageRow
            key={entry.package}
            entry={entry}
            isActive={entry.package === activePackage}
            onNavigate={onNavigate}
        />
    ))
    return (
        <>
            <DrawerDivider />
            {rows}
        </>
    )
}

function PackageRow({
    entry,
    isActive,
    onNavigate,
}: OverflowProps & { entry: NavPackage; isActive: boolean }) {
    const lastHref = useWorkspaceStore(s => s.lastPackageHref[entry.package])
    const openPackage = useOpenPackage()
    const open = () => openPackage(packageReturnHref(entry.package, lastHref))
    return (
        <DrawerRow
            testID={`nav-${entry.package}`}
            label={entry.label}
            Icon={getIcon(entry.icon)}
            isActive={isActive}
            onPress={() => onNavigate(open)}
        />
    )
}
