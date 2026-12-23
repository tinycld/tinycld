import {
    DrawerDivider,
    DrawerRow,
} from '@tinycld/core/client/internal/components/workspace/DrawerRow'
import { MAX_VISIBLE_TABS } from '@tinycld/core/client/internal/components/workspace/MobileTabBar'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { ServersDrawerSection } from '@tinycld/core/client/internal/components/workspace/ServersDrawerSection'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { appHref, packageReturnHref } from '@tinycld/core/client/lib/org-routes'
import { type NavPackage, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { LogOut, Settings, User, X } from 'lucide-react-native'
import { router } from 'one'
import { Pressable, ScrollView, Text, View } from 'react-native'

/** What a phone has no tab for: the settings, the servers, the sign-out and the packages after the first ones. */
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
            surface="rail-background"
            testID="more-drawer"
        >
            <DrawerHeader onClose={close} />
            {/* A sheet has a maximum height and does not scroll by itself: ten servers would cut off the sign-out */}
            <ScrollView
                contentContainerClassName="px-2 pb-4"
                showsVerticalScrollIndicator={false}
                bounces={false}
            >
                <DrawerRow
                    label="Settings"
                    Icon={Settings}
                    onPress={() => closeAnd(() => router.push(appHref('settings')))}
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
    const { user } = useAuth()
    const textColor = useThemeColor('rail-text')
    const activeColor = useThemeColor('rail-active-text')
    return (
        <View className="flex-row items-center gap-3 px-5 pb-3">
            <View className="h-9 w-9 items-center justify-center rounded-full bg-rail-active-text/15">
                <User size={18} color={activeColor} />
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
                hitSlop={12}
            >
                <X size={20} color={textColor} />
            </Pressable>
        </View>
    )
}

interface OverflowProps {
    onNavigate: (action: () => void) => void
}

function OverflowPackages({ onNavigate }: OverflowProps) {
    const entries = useSortedPackages().slice(MAX_VISIBLE_TABS)
    if (entries.length === 0) return null
    const rows = entries.map(entry => (
        <PackageRow key={entry.package} entry={entry} onNavigate={onNavigate} />
    ))
    return (
        <>
            <DrawerDivider />
            {rows}
        </>
    )
}

function PackageRow({ entry, onNavigate }: OverflowProps & { entry: NavPackage }) {
    const isActive = useActivePackage() === entry.package
    const lastHref = useWorkspaceStore(s => s.lastPackageHref[entry.package])
    const open = () => router.navigate(packageReturnHref(entry.package, lastHref))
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
