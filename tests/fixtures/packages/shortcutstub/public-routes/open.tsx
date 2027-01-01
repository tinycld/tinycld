import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A page that opens with no session. */
export default function ShortcutStubOpen() {
    return (
        <View className="flex-1 bg-background p-4" testID="shortcutstub-open">
            <EmptyState message="Open to all" />
        </View>
    )
}
