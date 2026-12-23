import type { ReactNode } from 'react'
import { type LayoutChangeEvent, Text, View } from 'react-native'

export interface CropLayoutProps {
    /** Puts the controls beside the frame, for a dialog with little height. */
    isLow: boolean
    onFrameAreaLayout: (event: LayoutChangeEvent) => void
    frame: ReactNode
    controls: ReactNode
}

/** The places of the frame and of its controls, for both platforms. The frame gets all the room that the controls leave. */
export function CropLayout({ isLow, onFrameAreaLayout, frame, controls }: CropLayoutProps) {
    // The same elements in both forms, so that a turn of the phone does not lose the crop
    return (
        <View className={`min-h-0 flex-1 gap-3 ${isLow ? 'flex-row items-center' : ''}`}>
            <View
                onLayout={onFrameAreaLayout}
                className="min-h-0 flex-1 items-center justify-center self-stretch"
            >
                {frame}
            </View>
            <View className={`items-center ${isLow ? 'flex-1 gap-1' : 'gap-3'}`}>
                {controls}
                <Text className="text-center text-sm text-muted-foreground">
                    Drag or zoom to choose the part that shows.
                </Text>
            </View>
        </View>
    )
}
