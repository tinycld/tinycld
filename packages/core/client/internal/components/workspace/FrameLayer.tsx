import { type LayerPlace, useBehindLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import type { ReactNode } from 'react'
import { Platform, View } from 'react-native'

// The frame draws these layers itself, and its parts hide behind them one by one
const FRAME_PLACES: readonly LayerPlace[] = ['sheet', 'page']

/** Around the navigator: on native, it hides the frame of the app behind a layer that is outside it. */
export function FrameLayer({ children }: { children: ReactNode }) {
    const behindLayer = useBehindLayer(FRAME_PLACES)
    if (Platform.OS === 'web') return children
    return (
        <View className="flex-1" {...behindLayer}>
            {children}
        </View>
    )
}
