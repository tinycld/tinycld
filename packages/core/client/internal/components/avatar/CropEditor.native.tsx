import { Image } from '@tinycld/core/client/components/Image'
import { CropLayout } from '@tinycld/core/client/internal/components/avatar/CropLayout'
import type {
    CropEditorHandle,
    CropEditorProps,
} from '@tinycld/core/client/internal/components/avatar/crop-editor-props'
import { cropText, panned, zoomedTo } from '@tinycld/core/client/internal/lib/crop-moves'
import { Button, ButtonIcon } from '@tinycld/core/client/ui/button'
import { type CropRect, clampCrop, cropToTransform } from '@tinycld/core/shared/lib/avatar'
import { type LucideIcon, Minus, Plus } from 'lucide-react-native'
import { type Ref, useImperativeHandle } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
    runOnJS,
    type SharedValue,
    useAnimatedStyle,
    useSharedValue,
} from 'react-native-reanimated'

/** The frame and the zoom, for a device. The crop is a shared value: a gesture moves the picture with no render. */
export function CropEditor({
    ref,
    imageUri,
    initialCrop,
    onCropChange,
    size,
    radius,
    onLoadError,
    ...layout
}: CropEditorProps & { ref?: Ref<CropEditorHandle> }) {
    const crop = useSharedValue(clampCrop(initialCrop))
    useImperativeHandle(ref, () => ({ crop: () => crop.value }), [crop])

    const reportCrop = (next: CropRect) => onCropChange?.(next)
    const change = (next: CropRect) => {
        crop.value = next
        reportCrop(next)
        AccessibilityInfo.announceForAccessibility(cropText(next))
    }
    const zoomBy = (step: number) => change(zoomedTo(crop.value, crop.value.zoom + step))
    const step = size / 10
    const actions: Record<string, () => void> = {
        left: () => change(panned(crop.value, -step, 0, size)),
        right: () => change(panned(crop.value, step, 0, size)),
        up: () => change(panned(crop.value, 0, -step, size)),
        down: () => change(panned(crop.value, 0, step, size)),
    }
    // The size of the view stays, and only its transform changes: a new size would need a layout for each frame
    const pictureStyle = useAnimatedStyle(() => {
        const { width, translateX, translateY } = cropToTransform(crop.value, size)
        return { transform: [{ translateX }, { translateY }, { scale: width / size }] }
    })
    const frame = (
        <GestureDetector gesture={useCropGesture(size, crop, reportCrop)}>
            <View
                testID="avatar-cropper-viewport"
                accessible
                accessibilityRole="image"
                accessibilityLabel="Picture in its frame"
                accessibilityActions={MOVES}
                onAccessibilityAction={event => actions[event.nativeEvent.actionName]?.()}
                className="overflow-hidden bg-surface-secondary"
                style={{ width: size, height: size, borderRadius: radius }}
            >
                <Animated.View
                    style={[{ width: size, height: size, transformOrigin: '0 0' }, pictureStyle]}
                >
                    <Image
                        testID="avatar-cropper-image"
                        url={imageUri}
                        onError={onLoadError}
                        style={{ width: size, height: size }}
                    />
                </Animated.View>
            </View>
        </GestureDetector>
    )
    const controls = (
        <View testID="avatar-cropper-zoom" className="flex-row gap-3">
            <ZoomButton label="Zoom out" icon={Minus} onPress={() => zoomBy(-0.5)} />
            <ZoomButton label="Zoom in" icon={Plus} onPress={() => zoomBy(0.5)} />
        </View>
    )
    return <CropLayout {...layout} frame={frame} controls={controls} />
}

const MOVES = [
    { name: 'left', label: 'Move left' },
    { name: 'right', label: 'Move right' },
    { name: 'up', label: 'Move up' },
    { name: 'down', label: 'Move down' },
]

function useCropGesture(
    size: number,
    crop: SharedValue<CropRect>,
    onEnd: (crop: CropRect) => void
) {
    return Gesture.Simultaneous(
        // It starts before the drag that closes a sheet, which needs 10 points
        Gesture.Pan()
            .minDistance(1)
            .onChange(({ changeX, changeY }) => {
                crop.value = panned(crop.value, changeX, changeY, size)
            })
            .onFinalize(() => {
                runOnJS(onEnd)(crop.value)
            }),
        Gesture.Pinch()
            .onChange(({ scaleChange }) => {
                crop.value = zoomedTo(crop.value, crop.value.zoom * scaleChange)
            })
            .onFinalize(() => {
                runOnJS(onEnd)(crop.value)
            })
    )
}

interface ZoomButtonProps {
    label: string
    icon: LucideIcon
    onPress: () => void
}

function ZoomButton({ label, icon, onPress }: ZoomButtonProps) {
    return (
        <Button
            variant="outline"
            accessibilityLabel={label}
            onPress={onPress}
            className="min-h-11 min-w-11"
        >
            <ButtonIcon as={icon} />
        </Button>
    )
}
