import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** An app with no page has no card in Settings → Apps, so an owner could not turn it off. */
export default function AutomationStubLanding() {
    return (
        <View className="flex-1 bg-background p-4" testID="automationstub-landing">
            <EmptyState message="Automation stub landing" />
        </View>
    )
}
