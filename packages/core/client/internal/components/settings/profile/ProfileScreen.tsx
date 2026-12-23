import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { AvatarSection } from '@tinycld/core/client/internal/components/settings/profile/AvatarSection'
import { ScrollView, View } from 'react-native'

/** What other people see of the signed-in user. */
export function ProfileScreen() {
    return (
        <CoreSettingsScreen
            id="account-profile"
            title="Profile"
            help="core:personalizing-your-avatar"
        >
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] gap-6 self-center">
                    <AvatarSection />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}
