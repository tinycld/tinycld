import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { View } from 'react-native'

interface HostsLoadErrorProps {
    isVisible: boolean
    onRetry: () => void
}

/** Says that the record types of a package did not load, which is another thing than a form that does not exist. */
export function HostsLoadError({ isVisible, onRetry }: HostsLoadErrorProps) {
    if (!isVisible) return null
    return (
        <View testID="forms-hosts-failed">
            <EmptyState
                message="Some record types did not load."
                action={{ label: 'Try again', onPress: onRetry }}
            />
        </View>
    )
}
