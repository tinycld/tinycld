import { Image } from '@tinycld/core/client/components/Image'
import { CropLayout } from '@tinycld/core/client/internal/components/avatar/CropLayout'
import type {
    CropEditorHandle,
    CropEditorProps,
} from '@tinycld/core/client/internal/components/avatar/crop-editor-props'
import {
    cropText,
    panned,
    withAspect,
    zoomedTo,
} from '@tinycld/core/client/internal/lib/crop-moves'
import { autoFocusDataSet } from '@tinycld/core/client/ui/overlay/focus'
import {
    type CropRect,
    clampCrop,
    cropToTransform,
    MAX_ZOOM,
} from '@tinycld/core/shared/lib/avatar'
import { type Ref, useEffect, useEffectEvent, useImperativeHandle, useState } from 'react'
import { Text, View, type ViewProps } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'

/** The frame and the zoom, for the web. */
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
    const [crop, setCrop] = useState(() => clampCrop(initialCrop))
    const [spoken, setSpoken] = useState('')
    useImperativeHandle(ref, () => ({ crop: () => crop }), [crop])
    const reportCrop = useEffectEvent((next: CropRect) => onCropChange?.(next))
    // Not in each handler: two steps of a drag can come before one render, and only the state has both
    useEffect(() => reportCrop(crop), [crop])

    const moveByKey = (dx: number, dy: number) => {
        const next = panned(crop, dx, dy, size)
        setCrop(next)
        setSpoken(cropText(next))
    }
    const { width, height, translateX, translateY } = cropToTransform(crop, size)
    const frame = (
        <GestureDetector gesture={useCropGesture(size, setCrop)}>
            <View
                testID="avatar-cropper-viewport"
                // With another role, a screen reader keeps the arrow keys for itself
                role="application"
                aria-label="Picture. The arrow keys move it."
                tabIndex={0}
                onKeyDown={onArrowKey(moveByKey)}
                dataSet={autoFocusDataSet({ autoFocus: true })}
                className="cursor-grab overflow-hidden bg-surface-secondary web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring web:focus-visible:ring-offset-2 web:focus-visible:ring-offset-background"
                style={{ width: size, height: size, borderRadius: radius }}
            >
                <Image
                    testID="avatar-cropper-image"
                    url={imageUri}
                    onError={onLoadError}
                    onLoad={picture => setCrop(current => withAspect(current, picture))}
                    className="absolute"
                    style={{ width, height, left: translateX, top: translateY }}
                />
            </View>
        </GestureDetector>
    )
    const controls = (
        <>
            <ZoomSlider zoom={crop.zoom} onZoom={zoom => setCrop(zoomedTo(crop, zoom))} />
            <Text accessibilityLiveRegion="polite" className="sr-only">
                {spoken}
            </Text>
        </>
    )
    return <CropLayout {...layout} frame={frame} controls={controls} />
}

type SetCrop = (change: (crop: CropRect) => CropRect) => void

function useCropGesture(size: number, setCrop: SetCrop) {
    const pan = (dx: number, dy: number) => setCrop(crop => panned(crop, dx, dy, size))
    const pinch = (scale: number) => setCrop(crop => zoomedTo(crop, crop.zoom * scale))
    return Gesture.Simultaneous(
        // It starts before the drag that closes a sheet, which needs 10 pixels
        Gesture.Pan()
            .minDistance(1)
            .onChange(({ changeX, changeY }) => {
                runOnJS(pan)(changeX, changeY)
            }),
        Gesture.Pinch().onChange(({ scaleChange }) => {
            runOnJS(pinch)(scaleChange)
        })
    )
}

const KEY_STEP = 10
const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-KEY_STEP, 0],
    ArrowRight: [KEY_STEP, 0],
    ArrowUp: [0, -KEY_STEP],
    ArrowDown: [0, KEY_STEP],
}

const onArrowKey =
    (move: (dx: number, dy: number) => void): ViewProps['onKeyDown'] =>
    event => {
        const step = ARROWS[event.nativeEvent.key]
        if (step === undefined) return
        // The page would scroll
        event.preventDefault()
        move(...step)
    }

function ZoomSlider({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
    // It does nothing: it starts before the drag of the sheet, which a finger that drifts down would start
    const hold = Gesture.Pan().minDistance(1)
    return (
        <GestureDetector gesture={hold}>
            <View className="w-full max-w-[260px]">
                <input
                    data-testid="avatar-cropper-zoom"
                    aria-label="Zoom"
                    aria-valuetext={`${Math.round(zoom * 100)}%`}
                    type="range"
                    min={1}
                    max={MAX_ZOOM}
                    step={0.1}
                    value={zoom}
                    onChange={event => onZoom(Number(event.target.value))}
                    className="h-11 w-full cursor-pointer accent-primary"
                />
            </View>
        </GestureDetector>
    )
}
