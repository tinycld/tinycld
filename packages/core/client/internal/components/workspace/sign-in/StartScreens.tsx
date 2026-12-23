import { ChangeServerLink } from '@tinycld/core/client/internal/components/ChangeServerLink'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SkeletonLayout } from '@tinycld/core/client/internal/components/workspace/SkeletonLayout'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'

// A host that takes a request and never answers holds the start for the 30 seconds of one request
const SLOW_START_MS = 3_000

function useIsSlow(): boolean {
    const [isSlow, setIsSlow] = useState(false)
    useEffect(() => {
        const timer = setTimeout(() => setIsSlow(true), SLOW_START_MS)
        return () => clearTimeout(timer)
    }, [])
    return isSlow
}

/** While the server tells who the user is. */
export function StartingScreen() {
    const isSlow = useIsSlow()
    return (
        <View className="flex-1" testID="starting" aria-busy>
            <SkeletonLayout />
            <SlowStart isVisible={isSlow} />
        </View>
    )
}

function SlowStart({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <View className="absolute inset-0 items-center justify-center gap-6">
            <ActivityIndicator size="large" color={color} accessibilityLabel="Loading" />
            <ChangeServerLink />
        </View>
    )
}

/** The server gave no answer. The app asks again by itself, so there is no button for it. */
export function UnreachableScreen() {
    const color = useThemeColor('muted-foreground')
    const host = useServerHost()
    return (
        <PreAuthCard
            testID="server-unreachable"
            title="The server does not answer"
            description={`${host} did not answer. Check your connection. The app tries again by itself.`}
        >
            <View className="flex-row items-center justify-between">
                <ActivityIndicator color={color} accessibilityLabel="Trying again" />
                <ChangeServerLink />
            </View>
        </PreAuthCard>
    )
}
