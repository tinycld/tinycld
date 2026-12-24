import { useParams } from 'one'
import { Text } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** Shows the id of its address, so the spec knows that a row carried its own id. */
export default function Detail() {
    const { id } = useParams<{ id: string }>()
    return (
        <Text testID="searchalphastub-detail" className="p-4 text-foreground">
            {id}
        </Text>
    )
}
