import { AppOrder } from '@tinycld/core/client/internal/components/settings/AppOrder'
import { ColorThemeChoice } from '@tinycld/core/client/internal/components/settings/ColorThemeChoice'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ThemeChoice } from '@tinycld/core/client/internal/components/settings/ThemeChoice'

/** What the app looks like for the signed-in user, on each device. */
export function AppearanceScreen() {
    return (
        <CoreSettingsScreen id="account-appearance" title="Appearance" help="core:themes">
            <SettingsGroup title="Theme">
                <ThemeChoice />
            </SettingsGroup>
            <SettingsGroup title="Accent color">
                <ColorThemeChoice />
            </SettingsGroup>
            <AppOrder />
        </CoreSettingsScreen>
    )
}
