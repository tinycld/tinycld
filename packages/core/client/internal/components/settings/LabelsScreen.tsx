import { LabelManagerPanel } from '@tinycld/core/client/internal/components/labels/LabelManagerPanel'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ScrollView, View } from 'react-native'

export function LabelsScreen() {
    return (
        <CoreSettingsScreen id="account-labels" title="Labels" help="core:labels">
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] self-center">
                    <LabelManagerPanel />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}
