import {
    SettingsGroup,
    SettingsLink,
} from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import { ThemeChoice } from '@tinycld/core/client/internal/components/settings/ThemeChoice'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { ScrollView, Text, View } from 'react-native'

/** The settings page: the account, and the settings screens of the packages. */
export function SettingsIndex() {
    return (
        <SettingsPage>
            <ScrollView contentContainerClassName="p-4">
                <View testID="settings-index" className="w-full max-w-[640px] gap-6 self-center">
                    <AccountGroup />
                    <SettingsGroup title="Theme">
                        <ThemeChoice />
                    </SettingsGroup>
                    <PackageSettingsGroup />
                </View>
            </ScrollView>
        </SettingsPage>
    )
}

function AccountGroup() {
    const { user } = useAuth()
    return (
        <SettingsGroup title="Account">
            <View className="px-4 py-3.5">
                <Text className="text-base text-foreground">{user.name}</Text>
                <Text testID="shell-user" className="text-sm text-muted-foreground">
                    {user.email}
                </Text>
            </View>
        </SettingsGroup>
    )
}

function PackageSettingsGroup() {
    const links = usePackages().flatMap(({ name, settings }) =>
        settings.map(({ id, label }) => (
            <SettingsLink
                key={`${name}/${id}`}
                testID={`settings-org-${name}-${id}`}
                label={label}
                href={appHref(`settings/${name}/${id}`)}
            />
        ))
    )
    if (links.length === 0) return null
    return <SettingsGroup title="Apps">{links}</SettingsGroup>
}
