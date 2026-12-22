import { ChangeServerLink } from '@tinycld/core/components/ChangeServerLink'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { hostOf } from '@tinycld/core/lib/server-origin'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { useServerAddress } from '@tinycld/core/lib/use-server-address'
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
    const color = useThemeColor('muted-foreground')
    const isSlow = useIsSlow()
    return (
        <View className="flex-1 items-center justify-center gap-6 bg-background" testID="starting">
            <ActivityIndicator size="large" color={color} accessibilityLabel="Loading" />
            <SlowStartLink isVisible={isSlow} />
        </View>
    )
}

function SlowStartLink({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ChangeServerLink />
}

/** The server gave no answer. The app asks again by itself, so there is no button for it. */
export function UnreachableScreen() {
    const color = useThemeColor('muted-foreground')
    const host = hostOf(useServerAddress() ?? '')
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
