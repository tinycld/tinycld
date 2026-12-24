import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { AvatarSection } from '@tinycld/core/client/internal/components/settings/profile/AvatarSection'

/** What other people see of the signed-in user. */
export function ProfileScreen() {
    return (
        <CoreSettingsScreen
            id="account-profile"
            title="Profile"
            help="core:personalizing-your-avatar"
        >
            <AvatarSection />
        </CoreSettingsScreen>
    )
}
