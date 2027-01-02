import { coreSettingsLinks } from '@tinycld/core/client/internal/components/settings/core-settings-links'
import {
    SettingsGroup,
    SettingsLink,
} from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import {
    type SettingsRow,
    type SettingsSection,
    settingsSections,
} from '@tinycld/core/client/internal/components/settings/settings-sections'
import {
    useAreAppsKnown,
    useHasPackageSettings,
    useOpenPackages,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useShownUser } from '@tinycld/core/client/internal/lib/use-shown-user'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { type InstalledPackage, usePackages } from '@tinycld/core/client/lib/packages'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { ScrollView, Text, View } from 'react-native'

const nameOf = ({ name }: InstalledPackage) => name

/** The settings page: the account, then the screens of core and of the open packages that the role can open. */
export function SettingsIndex() {
    const { role, isReady, isError } = useCurrentRole()
    const areAppsKnown = useAreAppsKnown()
    // A failure of the groups has no row here: the page has many rows that need none
    const operator = useOperatorGroups()
    const isRoleLoading = (!isReady && !isError) || operator.isLoading
    const hasSettings = useHasPackageSettings()
    const packages = useOpenPackages(usePackages(), nameOf).filter(({ name }) => hasSettings(name))
    const sections = settingsSections(role, coreSettingsLinks, packages, operator.groups)
    const account = sections.find(section => section.key === 'Account')
    const others = sections.filter(section => section !== account)
    return (
        <SettingsPage>
            <ScrollView contentContainerClassName="p-4">
                <View testID="settings-index" className="w-full max-w-[640px] gap-6 self-center">
                    <AccountGroup rows={account?.rows ?? []} />
                    <SectionGroups sections={others} />
                </View>
                <MoreLoading isVisible={isRoleLoading || !areAppsKnown} />
            </ScrollView>
        </SettingsPage>
    )
}

/**
 * For the specs, and for a screen reader on the web only: until the role is known, the groups for a manager are not there,
 * until the operator groups are known, some rows of the system, and until the hidden apps and the state of the terms are
 * known, the groups of some packages. On native a screen reader says nothing about it.
 */
function MoreLoading({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View
            testID="settings-role-loading"
            accessibilityRole="progressbar"
            accessibilityLabel="Loading more settings"
            aria-busy
        />
    )
}

function AccountGroup({ rows }: { rows: SettingsRow[] }) {
    const user = useShownUser()
    return (
        <SettingsGroup title="Account">
            <View className="px-4 py-3.5">
                <Text className="text-base text-foreground">{user.name}</Text>
                <Text testID="shell-user" className="text-sm text-muted-foreground">
                    {user.email}
                </Text>
            </View>
            <Rows rows={rows} />
        </SettingsGroup>
    )
}

function SectionGroups({ sections }: { sections: SettingsSection[] }) {
    return sections.map(({ key, title, rows }) => (
        <SettingsGroup key={key} title={title}>
            <Rows rows={rows} />
        </SettingsGroup>
    ))
}

function Rows({ rows }: { rows: SettingsRow[] }) {
    return rows.map(({ testID, label, path, icon }) => (
        <SettingsLink
            key={testID}
            testID={testID}
            label={label}
            icon={icon}
            href={appHref(`settings/${path}`)}
        />
    ))
}
