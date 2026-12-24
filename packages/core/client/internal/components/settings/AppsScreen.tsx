import { AppList } from '@tinycld/core/client/internal/components/settings/AppList'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { Text } from 'react-native'

/** Which of the installed apps the organization uses. */
export function AppsScreen() {
    return (
        <CoreSettingsScreen id="system-apps" title="Apps" help="core:hiding-apps">
            <SettingsGroup title="Apps that show">
                <Text className="px-4 pt-3.5 text-sm text-muted-foreground">
                    Clear an app to hide it for each person, also for you. Its data stays. Select it
                    to show it again.
                </Text>
                <AppList />
            </SettingsGroup>
        </CoreSettingsScreen>
    )
}
