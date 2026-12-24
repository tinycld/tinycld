import { shouldSettleDrawerOpen } from '@tinycld/core/client/internal/lib/drawer-release'
import { useHasPageBehind } from '@tinycld/core/client/internal/lib/use-has-page-behind'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useOverlayLayer, wasConsumedByLayerDismissal } from '@tinycld/core/client/ui/overlay'
import { BACKDROP_PROPS, useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { LayerFocusHolder } from '@tinycld/core/client/ui/overlay/focus-holder'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { useBlurOnClose } from '@tinycld/core/client/ui/overlay/hold-native-focus'
import { type ReactNode, useEffect, useState } from 'react'
import {
    type GestureResponderEvent,
    Pressable,
    StyleSheet,
    View,
    type ViewInstance,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
    runOnJS,
    type SharedValue,
    useAnimatedStyle,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated'

const PANEL_WIDTH = 280
const EDGE_WIDTH = 20
const SPRING = { damping: 25, stiffness: 200, mass: 0.8 }

const clampPosition = (position: number) => {
    'worklet'
    return Math.max(-PANEL_WIDTH, Math.min(0, position))
}

/**
 * The position of the panel (0 is open, `-PANEL_WIDTH` is closed) and the two swipes that move it: from the left edge to
 * open, and on the open drawer to close.
 */
function useDrawerMotion(isOpen: boolean) {
    const setDrawerOpen = useWorkspaceStore(s => s.setDrawerOpen)
    const isEdgeSwipeSuspended = useWorkspaceStore(s => s.isEdgeSwipeSuspended)
    const position = useSharedValue(-PANEL_WIDTH)

    useEffect(() => {
        position.value = withSpring(isOpen ? 0 : -PANEL_WIDTH, SPRING)
    }, [isOpen, position])

    const settle = (event: { translationX: number; velocityX: number }) => {
        'worklet'
        const shouldOpen = shouldSettleDrawerOpen(
            position.value,
            event.translationX,
            event.velocityX,
            PANEL_WIDTH
        )
        position.value = withSpring(shouldOpen ? 0 : -PANEL_WIDTH, SPRING)
        runOnJS(setDrawerOpen)(shouldOpen)
    }
    const openGesture = Gesture.Pan()
        .enabled(!isEdgeSwipeSuspended)
        .activeOffsetX(10)
        .onUpdate(event => {
            position.value = clampPosition(event.translationX - PANEL_WIDTH)
        })
        .onEnd(settle)
    const closeGesture = Gesture.Pan()
        .activeOffsetX(-10)
        .onUpdate(event => {
            position.value = clampPosition(event.translationX)
        })
        .onEnd(settle)
    return { position, openGesture, closeGesture }
}

/** True from the first time that the drawer opens: the content of a sidebar reads records, and few users open it. */
function useWasOpened(isOpen: boolean): boolean {
    const [wasOpened, setWasOpened] = useState(isOpen)
    if (isOpen && !wasOpened) setWasOpened(true)
    return wasOpened
}

interface MobileDrawerProps {
    isVisible: boolean
    children: ReactNode
}

/** The sidebar of a package on a phone. */
export function MobileDrawer({ isVisible, children }: MobileDrawerProps) {
    if (!isVisible) return null
    return <DrawerPanel>{children}</DrawerPanel>
}

function DrawerPanel({ children }: { children: ReactNode }) {
    const isOpen = useWorkspaceStore(s => s.isDrawerOpen)
    const setDrawerOpen = useWorkspaceStore(s => s.setDrawerOpen)
    const hasPageBehind = useHasPageBehind()
    const { position, openGesture, closeGesture } = useDrawerMotion(isOpen)
    const pressBackdrop = useDrawerLayer(isOpen, () => setDrawerOpen(false))
    const frontLayer = useFrontLayer(isOpen, 'page')
    const [panel, setPanel] = useState<ViewInstance | null>(null)
    // On web, the closed panel stays on the page, and it must not keep the focus
    useLayerFocus({ isActive: isOpen, container: panel as unknown as HTMLElement | null })
    useBlurOnClose(isOpen, panel)
    const wasOpened = useWasOpened(isOpen)
    const { left } = useDeviceInsets()
    const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.value }] }))

    return (
        <>
            <GestureDetector gesture={openGesture}>
                <View
                    // On a page with another one behind it, the same swipe goes back: the page below must get the touch
                    pointerEvents={isOpen || hasPageBehind ? 'none' : 'auto'}
                    style={[
                        StyleSheet.absoluteFill,
                        { right: undefined, width: EDGE_WIDTH, zIndex: 200 },
                    ]}
                />
            </GestureDetector>
            <GestureDetector gesture={closeGesture}>
                <View
                    style={[StyleSheet.absoluteFill, { zIndex: 201 }]}
                    pointerEvents={isOpen ? 'auto' : 'none'}
                    aria-hidden={!isOpen}
                    {...frontLayer}
                >
                    <Backdrop position={position} onPress={pressBackdrop} />
                    <Animated.View
                        ref={setPanel}
                        testID="mobile-drawer-panel"
                        className="absolute bottom-0 left-0 top-0 bg-sidebar-background"
                        style={[{ width: PANEL_WIDTH, paddingLeft: left }, panelStyle]}
                    >
                        <LayerFocusHolder isActive={isOpen} />
                        <DrawerContent isMounted={wasOpened} isOpen={isOpen}>
                            {children}
                        </DrawerContent>
                    </Animated.View>
                </View>
            </GestureDetector>
        </>
    )
}

/** Closes the drawer on Escape and on the back button of Android. Gives the handler for a press on the backdrop. */
function useDrawerLayer(isOpen: boolean, close: () => void) {
    const { isTopLayer } = useOverlayLayer({
        isOpen,
        nodes: () => [],
        onDismiss: close,
        dismissOnOutside: false,
        isPanel: true,
    })
    return (event: GestureResponderEvent) => {
        // A press that closes a menu above the drawer must not also close the drawer
        const press = event.nativeEvent as { pointerId?: number }
        if (isTopLayer() && !wasConsumedByLayerDismissal(press)) close()
    }
}

interface BackdropProps {
    position: SharedValue<number>
    onPress: (event: GestureResponderEvent) => void
}

function Backdrop({ position, onPress }: BackdropProps) {
    const style = useAnimatedStyle(() => ({
        opacity: (position.value + PANEL_WIDTH) / PANEL_WIDTH,
    }))
    return (
        <Animated.View style={[StyleSheet.absoluteFill, style]}>
            <Pressable
                {...BACKDROP_PROPS}
                testID="mobile-drawer-backdrop"
                accessibilityLabel="Close sidebar"
                className="flex-1 bg-overlay-backdrop"
                onPress={onPress}
            />
        </Animated.View>
    )
}

interface DrawerContentProps {
    isMounted: boolean
    isOpen: boolean
    children: ReactNode
}

function DrawerContent({ isMounted, isOpen, children }: DrawerContentProps) {
    if (!isMounted) return null
    // The test id is there only when the user can see the sidebar
    return (
        <View testID={isOpen ? 'package-sidebar-mounted' : undefined} className="min-h-0 flex-1">
            {children}
        </View>
    )
}
