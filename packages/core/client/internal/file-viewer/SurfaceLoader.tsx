import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { View } from 'react-native'

/**
 * Over the place of the frame until the document shows. The frame stays laid out below it and goes on loading: a web view
 * with no layout may not draw.
 */
export function SurfaceLoader({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="absolute inset-0 bg-background">
            <LoadingState label="Loading" />
        </View>
    )
}
