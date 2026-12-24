import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function NoteStubLanding() {
    return (
        <View className="flex-1 bg-background p-4" testID="notestub-landing">
            <EmptyState message="Note stub landing" />
        </View>
    )
}
