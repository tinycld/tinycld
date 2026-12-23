import { AppOrder } from '@tinycld/core/client/internal/components/settings/AppOrder'
import { ColorThemeChoice } from '@tinycld/core/client/internal/components/settings/ColorThemeChoice'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ThemeChoice } from '@tinycld/core/client/internal/components/settings/ThemeChoice'
import { ScrollView, View } from 'react-native'

/** What the app looks like for the signed-in user, on each device. */
export function AppearanceScreen() {
    return (
        <CoreSettingsScreen id="account-appearance" title="Appearance">
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] gap-6 self-center">
                    <SettingsGroup title="Theme">
                        <ThemeChoice />
                    </SettingsGroup>
                    <SettingsGroup title="Accent color">
                        <ColorThemeChoice />
                    </SettingsGroup>
                    <AppOrder />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}
