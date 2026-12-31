import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { Text, View } from 'react-native'

/** A record that is in the store shows before this time, so that the page does not flash. */
const SHOWS_AFTER_MS = 300

/**
 * What a page shows while its record loads: nothing for a moment, then that the page loads. With no connection it says
 * so, because the record comes only when the connection is back. The page then opens by itself.
 *
 *     if (isLoading) return <PageLoading />
 */
export function PageLoading() {
    const isOffline = useConnectionStateStore(s => s.state !== 'hidden')
    const isSlow = useIsAfter(SHOWS_AFTER_MS)
    if (!isSlow) return null
    return isOffline ? <Offline /> : <LoadingState message="Loading…" />
}

function Offline() {
    return (
        <View className="flex-1 items-center justify-center p-5">
            <Text
                testID="page-offline"
                accessibilityLiveRegion="polite"
                className="text-center text-sm text-muted-foreground"
            >
                No connection to the server. This page opens when the connection is back.
            </Text>
        </View>
    )
}
