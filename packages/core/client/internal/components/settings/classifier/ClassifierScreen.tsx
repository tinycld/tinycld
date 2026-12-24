import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ConnectionSection } from '@tinycld/core/client/internal/components/settings/classifier/ConnectionSection'
import { LimitsSection } from '@tinycld/core/client/internal/components/settings/classifier/LimitsSection'
import { useClassifierSettings } from '@tinycld/core/client/internal/components/settings/classifier/use-classifier-settings'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ScrollView, Text, View } from 'react-native'

/** The classifier for an owner or an admin: its connection, its spend and its limits. */
export function ClassifierScreen() {
    return (
        <CoreSettingsScreen
            id="ai-classification"
            title="AI classification"
            help="core:ai-classification"
        >
            <ScrollView
                contentContainerClassName="p-4"
                keyboardShouldPersistTaps="handled"
                // Without it, the keyboard of iOS covers the lower inputs, and the page cannot scroll them above it
                automaticallyAdjustKeyboardInsets
            >
                <View className="w-full max-w-[640px] gap-6 self-center">
                    <Text className="text-sm text-muted-foreground">
                        Apps can ask an AI model to choose a label for an item, such as a mail. For
                        this, the server sends details of the item, and sometimes its text, to
                        OpenRouter, an outside service. Each request costs money.
                    </Text>
                    <ConnectionSection />
                    <Limits />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}

function Limits() {
    const { stored, isReady, isError, retry, save } = useClassifierSettings()
    // The defaults would look like the saved numbers
    if (!isReady) {
        return <LoadFailure testID="classifier-failure" isVisible={isError} onRetry={retry} />
    }
    return <LimitsSection stored={stored} save={save} />
}
