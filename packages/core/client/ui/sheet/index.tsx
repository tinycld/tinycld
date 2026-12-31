import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { useShowsField } from '@tinycld/core/client/internal/components/show-field'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useIsInOverlayDrawer } from '@tinycld/core/client/ui/drawer/overlay-context'
import {
    BACKDROP_PROPS,
    backdropName,
    LayerScope,
    PlacedPortal,
    useLayerFocus,
    useOverlayLayer,
    useOverlayPlace,
    wasConsumedByLayerDismissal,
} from '@tinycld/core/client/ui/overlay'
import { AbandonedScope, HIDDEN } from '@tinycld/core/client/ui/overlay/abandoned-scope'
import { useOpenUnlessCovered } from '@tinycld/core/client/ui/overlay/covered'
import { LayerFocusHolder } from '@tinycld/core/client/ui/overlay/focus-holder'
import { useFrontLayer, useSheetHost } from '@tinycld/core/client/ui/overlay/front-layer'
import {
    useBlurOnClose,
    useHoldNativeFocusOut,
} from '@tinycld/core/client/ui/overlay/hold-native-focus'
import { useSurfaceKeys } from '@tinycld/core/client/ui/overlay/surface-keys'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { shouldDismissSwipe } from '@tinycld/core/client/ui/swipe-dismiss/should-dismiss'
import { X } from 'lucide-react-native'
import type { ReactNode, RefObject } from 'react'
import {
    createContext,
    useCallback,
    useContext,
    useDeferredValue,
    useLayoutEffect,
    useRef,
    useState,
} from 'react'
import {
    Pressable,
    ScrollView,
    type ScrollViewInstance,
    StyleSheet,
    Text,
    View,
    type ViewInstance,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
    runOnJS,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated'
import { useClosingChildren } from './closing-children'
import { keyboardCap, keyboardLiftFor, useKeyboardCover } from './keyboard-cover'
import { SurfaceRoomProvider, surfaceRoom, useSurfaceRoom } from './surface-room'

const SPRING_CONFIG = { damping: 28, stiffness: 220, mass: 0.8 }
// Off-screen fallback before the sheet has measured itself (first open frame).
const INITIAL_OFFSCREEN = 1000

/** The edge a sheet rests on and slides in from. */
export type SheetSide = 'top' | 'bottom'

// The rounded corners and the border face away from the edge the sheet rests on.
const SIDE_CLASS: Record<SheetSide, string> = {
    bottom: 'absolute left-0 right-0 bottom-0 rounded-t-2xl border-t border-border',
    top: 'absolute left-0 right-0 top-0 rounded-b-2xl border-b border-border',
}

// Footer padding depends on which edge the sheet rests on; the footer is a
// descendant, so the side reaches it by context rather than a prop.
const SheetSideContext = createContext<SheetSide>('bottom')

// True when the surface itself already clears the home indicator (a bottom
// sheet in the root host), so the footer must not add the inset a second time.
const SheetPadsBottomInsetContext = createContext(false)

/**
 * The edge surface: what a Dialog, a Menu and a Popover become on a phone,
 * and what the mobile More menu, the notification drawer and the file picker
 * are on every breakpoint. It rests on the bottom edge by default; `side="top"`
 * hangs it from the top edge instead, which a Menu prefers because most menu
 * triggers sit near the top of the screen.
 *
 * Rendered into the `sheet` overlay host — the mobile chrome's content
 * region, which ends at the top of the tab bar and starts below the status
 * bar — so a bottom sheet rests exactly on the bar and a top sheet clears the
 * status bar, with no offset either way. Where no such host is mounted it
 * falls back to the root host and insets its own resting edge (the top edge
 * under the status bar, the bottom edge over the home indicator); a sheet that
 * opens while a layer above that region is open (an overlay Drawer, a centered
 * Dialog) takes the root host too, to draw above it (`useSheetHost`). Backdrop first,
 * sheet second: the sheet paints above the backdrop by sibling order, no
 * z-index needed.
 *
 * Drag away from the edge past a threshold (or a fast flick) asks the owner to
 * close, and the sheet springs back to rest when the owner keeps it open; a
 * short drag snaps back; the backdrop and Escape dismiss. Height is intrinsic
 * to the content, capped at `maxHeightPercent` of the host (or fixed at it with
 * `fillsHost`); a `Sheet.Body` inside scrolls once that cap bites while the
 * title row and `Sheet.Footer` stay put.
 */
interface SheetProps {
    isOpen: boolean
    /** It can refuse, and then it must change nothing. */
    onClose: () => void
    /** Close when the path changes (the default). See Dialog's `closesOnNavigate`. */
    closesOnNavigate?: boolean
    children: ReactNode
    /** Renders a title row with a close button. */
    title?: string
    /** The content has a close button of its own, so a screen reader does not find the backdrop as a second one. */
    hasOwnClose?: boolean
    /**
     * The sheet's accessible name, for a sheet that shows no title row (a
     * Dialog with its own header). Default: `title`.
     */
    label?: string
    description?: string
    /** The edge the sheet rests on. Default 'bottom'. */
    side?: SheetSide
    /** Max height as a fraction of the host (0–1). Default 0.85. */
    maxHeightPercent?: number
    /**
     * Take `maxHeightPercent` of the host as a fixed height instead of the
     * content's height, so a child with `flex: 1` fills the space the host
     * really gives (the host is not the window: on a phone it ends at the tab
     * bar). In the root host a filled sheet reaches both screen edges, so it
     * clears the status bar and the home indicator. Default false.
     */
    fillsHost?: boolean
    /** Background theme token for the sheet surface. Default 'background'. */
    surface?: Parameters<typeof useThemeColor>[0]
    /** Hide the drag-handle pill (shown by default). */
    hideHandle?: boolean
    /** Focused on open (web) instead of the sheet's first focusable. That one gets the focus when this one cannot take it. */
    initialFocusRef?: RefObject<{ focus: () => void } | null>
    /** Moves the focus on close in place of the default restore (see Dialog's `onRestoreFocus`). */
    onRestoreFocus?: () => void
    /** Web: a key in the sheet, also on its close button. The keys of a Menu that shows as a sheet. */
    onKeyDown?: (event: KeyboardEvent) => void
    testID?: string
}

function SheetRoot({
    isOpen: isOpenProp,
    onClose,
    closesOnNavigate = true,
    children,
    title,
    hasOwnClose = false,
    label = title,
    description,
    side = 'bottom',
    maxHeightPercent = 0.85,
    fillsHost = false,
    surface = 'background',
    hideHandle = false,
    initialFocusRef,
    onRestoreFocus,
    onKeyDown,
    testID,
}: SheetProps) {
    // A sheet that covered content opens by itself would draw over the cover.
    const isKeptOpen = useOpenUnlessCovered(isOpenProp)
    // An abandoned sheet is still open here, so it has its live children: its
    // owner needs them for the end of a save.
    const shownChildren = useClosingChildren(isKeptOpen, children)
    // An abandoned sheet slides out as a closed one, and its content stays
    // mounted until the owner closes it.
    const { isAbandoned, watcher } = useCloseOnNavigate(isKeptOpen, onClose, closesOnNavigate)
    const isOpen = isKeptOpen && !isAbandoned
    const overlayBg = useThemeColor('overlay-backdrop')
    const surfaceBg = useThemeColor(surface)
    const handleColor = useThemeColor('border')
    const insets = useDeviceInsets()
    // The context is for a sheet that mounts open together with its Drawer: its
    // effects run first, so the Drawer is not in the list of the layers yet.
    const { host: hostAtOpen, isChosen: isHostChosen } = useSheetHost(isKeptOpen)
    const place = useOverlayPlace(useIsInOverlayDrawer() ? 'root' : hostAtOpen)
    const rendersInSheetHost = place.host === 'sheet'
    // The OS setting, read once at start as reanimated's own animations read
    // it. Reduced, the sheet is drawn at rest and leaves at once.
    const isReducedMotion = useReducedMotion()

    // Sign of the off-screen direction: a bottom sheet leaves downward
    // (positive translateY), a top sheet upward. Captured by the worklets
    // below as a plain number, like SPRING_CONFIG.
    const dir = side === 'top' ? -1 : 1
    const sheetHeight = useSharedValue(INITIAL_OFFSCREEN)
    const translateY = useSharedValue(dir * INITIAL_OFFSCREEN)
    const backdropOpacity = useSharedValue(0)
    const [mounted, setMounted] = useState(false)
    const seededDir = useRef(dir)
    // State from a callback ref, as Dialog's: the surface mounts inside the
    // host a commit after this component does, and the focus effect must run then.
    const [surfaceNode, setSurfaceNode] = useState<ViewInstance | null>(null)

    const close = useCallback(() => onClose(), [onClose])

    // A swipe only asks to close: the owner may refuse and keep `isOpen` true
    // (a write on the way). The sheet stays where the finger left it until a
    // commit after the request shows the answer, so a close slides on from
    // there and a refusal springs back with no exit animation to undo. The
    // count is state so that commit happens even when the owner changes nothing.
    // It is deferred, because an owner that closes by a change of the address
    // closes in a transition: React commits a deferred value after those.
    const [requestedSwipeDismiss, setSwipeDismissRequest] = useState(0)
    const swipeDismissRequest = useDeferredValue(requestedSwipeDismiss)
    const answeredSwipeDismiss = useRef(0)
    const requestSwipeDismiss = useCallback(() => {
        onClose()
        setSwipeDismissRequest(n => n + 1)
    }, [onClose])

    useLayoutEffect(() => {
        if (answeredSwipeDismiss.current === swipeDismissRequest) return
        answeredSwipeDismiss.current = swipeDismissRequest
        // Closed: the open/close effect below slides the sheet out from the
        // drag position.
        if (!isOpen) return
        translateY.value = isReducedMotion ? 0 : withSpring(0, SPRING_CONFIG)
    }, [swipeDismissRequest, isOpen, translateY, isReducedMotion])

    useLayoutEffect(() => {
        if (isOpen) {
            // The side can change while the sheet is closed, or in the commit
            // right after it opens (a Menu derives it from its trigger on
            // open), and the value was seeded for the old side: start off-screen
            // on the edge the sheet rests on now, or a top sheet would be drawn
            // at the bottom and slide up. A layout effect, so the re-seed lands
            // before the first frame of the spring is painted.
            if (!mounted || seededDir.current !== dir) translateY.value = dir * INITIAL_OFFSCREEN
            seededDir.current = dir
            setMounted(true)
            translateY.value = isReducedMotion ? 0 : withSpring(0, SPRING_CONFIG)
            backdropOpacity.value = isReducedMotion ? 1 : withTiming(1, { duration: 200 })
        } else if (mounted) {
            // No slide-out to wait for: unmount now, so the closed sheet's
            // nodes do not stay in the DOM (and the accessibility tree) for
            // the exit window.
            if (isReducedMotion) {
                setMounted(false)
                return
            }
            translateY.value = withSpring(dir * sheetHeight.value, SPRING_CONFIG)
            backdropOpacity.value = withTiming(0, { duration: 150 })
            const timeout = setTimeout(() => setMounted(false), 300)
            return () => clearTimeout(timeout)
        }
    }, [isOpen, translateY, backdropOpacity, mounted, sheetHeight, dir, isReducedMotion])

    // The backdrop covers the host, so an outside press is a backdrop press;
    // the layer joins the stack for Escape and the Android back button only.
    const { isTopLayer } = useOverlayLayer({
        isOpen,
        nodes: () => [surfaceNode as unknown as Node | null],
        onDismiss: close,
        dismissOnOutside: false,
        // Same rule as Dialog: a sheet owns the screen, so the app behind it
        // goes inert. See AppContent in ui/overlay/host.tsx.
        isModal: true,
    })
    // Same focus as Dialog: the app behind is inert, so without this focus
    // falls to the body on open and stays there after close.
    useLayerFocus({
        isActive: isOpen,
        container: surfaceNode as unknown as HTMLElement | null,
        initialFocusRef,
        onRestoreFocus,
    })
    useSurfaceKeys(surfaceNode, onKeyDown)
    useBlurOnClose(isOpen, surfaceNode)
    useHoldNativeFocusOut(isAbandoned, surfaceNode)
    const frontLayer = useFrontLayer(isOpen, rendersInSheetHost ? 'sheet' : 'root')

    const panGesture = Gesture.Pan()
        // A signed offset starts the pan only on a drag away from the edge:
        // down for a bottom sheet, up for a top sheet. A plain 10 would start
        // it on a downward drag only, so a top sheet could never be swiped.
        .activeOffsetY(dir * 10)
        .onUpdate(e => {
            // Only movement away from the edge moves the sheet.
            translateY.value = dir * Math.max(0, dir * e.translationY)
        })
        .onEnd(e => {
            // A dismissal asks the owner to close; the request effect above
            // springs the sheet back on a refusal.
            if (shouldDismissSwipe(e.translationY, e.velocityY, dir)) {
                runOnJS(requestSwipeDismiss)()
            } else {
                translateY.value = isReducedMotion ? 0 : withSpring(0, SPRING_CONFIG)
            }
        })

    const keyboard = useKeyboardCover(mounted)

    const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }))

    // The sheet host already sits below the status bar, but the root host (the
    // fallback, or the host a sheet inside a Drawer takes) reaches the top of
    // the screen: there a top sheet, or a sheet that fills the host from either
    // side, has its top edge under the status bar and pads it.
    const reachesTop = side === 'top' || fillsHost
    const paddingTop = reachesTop && !rendersInSheetHost ? insets.top : 0
    // Likewise the sheet host ends above the home indicator (at the tab bar),
    // but the root host reaches the screen edge: a bottom sheet there pads its
    // own bottom, so its last row clears the indicator with or without a footer.
    const reachesBottom = side === 'bottom' || fillsHost
    const padsBottomInset = reachesBottom && !rendersInSheetHost
    const paddingBottom = padsBottomInset ? insets.bottom : 0
    // At the sides, the two hosts reach the screen edge. The exception is the
    // left side of the sheet host beside the rail, which takes that inset: a
    // phone that turned below an open sheet.
    const isMobile = useBreakpoint() === 'mobile'
    const paddingLeft = rendersInSheetHost && !isMobile ? 0 : insets.left
    // A percentage of the absolute-filled host, on web and native alike.
    const hostShare = `${maxHeightPercent * 100}%` as const
    // While the keyboard covers part of the host, the cap is the room left
    // above it, so the sheet's top edge stays on screen.
    const cover = keyboard.cover
    const cap =
        cover &&
        keyboardCap({
            side,
            hostHeight: cover.hostHeight,
            overlap: cover.overlap,
            paddingBottom,
            topReserve: rendersInSheetHost ? 0 : insets.top,
            maxHeightPercent,
        })
    const maxHeight = cap ?? hostShare
    const heightStyle = fillsHost ? { height: maxHeight } : { maxHeight }
    const room = surfaceRoom(cap)
    const showsHandle = !hideHandle && room === 'full'
    const hasTitleClose = Boolean(title) && room !== 'tiny'
    const keyboardOverlap = keyboard.overlap
    const sheetStyle = useAnimatedStyle(() => ({
        transform: [
            {
                translateY:
                    translateY.value - keyboardLiftFor(side, keyboardOverlap.value, paddingBottom),
            },
        ],
    }))

    // Also while it is only open for its owner: a sheet that shows again on the
    // way back to its page is not `mounted` in this render, and must keep its
    // content. At the open, the content waits for its host.
    const keepsContent = isKeptOpen && isHostChosen
    if (!mounted && !keepsContent) return <>{watcher}</>

    return (
        <>
            {/* Beside the portal: when the `sheet` host goes away, the portal
                mounts its content again in the root host, and the watcher would
                then take the new path as the one of the open. */}
            {watcher}
            <PlacedPortal place={place}>
                <LayerScope onEscape={close} isActive={isOpen} isHidden={!mounted}>
                    <View
                        ref={keyboard.hostRef}
                        onLayout={keyboard.onHostLayout}
                        style={[StyleSheet.absoluteFill, !mounted && HIDDEN]}
                        pointerEvents={isOpen ? 'auto' : 'none'}
                        {...frontLayer}
                    >
                        <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
                            <Pressable
                                {...BACKDROP_PROPS}
                                style={[StyleSheet.absoluteFill, { backgroundColor: overlayBg }]}
                                // Both guards, exactly as Dialog's backdrop — on the
                                // mobile breakpoint a Dialog IS a Sheet, so the
                                // rules-builder case lives here too. `isTopLayer` for a
                                // press while a menu is still open, and
                                // `wasConsumedByLayerDismissal` for the click that
                                // follows the press which closed it.
                                onPress={event => {
                                    if (!isTopLayer()) return
                                    const native = event?.nativeEvent as
                                        | { pointerId?: number }
                                        | undefined
                                    if (wasConsumedByLayerDismissal(native)) return
                                    close()
                                }}
                                {...backdropName(hasOwnClose || hasTitleClose)}
                            />
                        </Animated.View>

                        <GestureDetector gesture={panGesture}>
                            <Animated.View
                                ref={setSurfaceNode}
                                testID={testID}
                                // A sheet owns the screen like a Dialog (the app
                                // behind goes inert), so it is announced as a
                                // modal dialog, named by its title.
                                role="dialog"
                                aria-modal
                                aria-label={label}
                                accessibilityViewIsModal
                                tabIndex={-1}
                                onLayout={e => {
                                    sheetHeight.value = e.nativeEvent.layout.height
                                }}
                                className={SIDE_CLASS[side]}
                                style={[
                                    heightStyle,
                                    {
                                        backgroundColor: surfaceBg,
                                        paddingTop,
                                        paddingBottom,
                                        paddingLeft,
                                        paddingRight: insets.right,
                                    },
                                    sheetStyle,
                                ]}
                            >
                                <SheetSideContext.Provider value={side}>
                                    <SheetPadsBottomInsetContext.Provider value={padsBottomInset}>
                                        <SurfaceRoomProvider value={room}>
                                            <LayerFocusHolder isActive={isOpen} />
                                            <Handle
                                                isVisible={showsHandle && side === 'bottom'}
                                                color={handleColor}
                                            />
                                            <SheetHeader
                                                title={title}
                                                description={description}
                                                onClose={close}
                                            />
                                            <AbandonedScope isAbandoned={isAbandoned}>
                                                {shownChildren}
                                            </AbandonedScope>
                                            <Handle
                                                isVisible={showsHandle && side === 'top'}
                                                color={handleColor}
                                            />
                                        </SurfaceRoomProvider>
                                    </SheetPadsBottomInsetContext.Provider>
                                </SheetSideContext.Provider>
                            </Animated.View>
                        </GestureDetector>
                    </View>
                </LayerScope>
            </PlacedPortal>
        </>
    )
}

/** The drag pill, drawn at the edge the user pulls away from. */
function Handle({ isVisible, color }: { isVisible: boolean; color: string }) {
    if (!isVisible) return null
    return (
        <View className="items-center py-2.5" testID="sheet-handle">
            <View className="w-9 h-1 rounded-sm" style={{ backgroundColor: color }} />
        </View>
    )
}

function SheetHeader({
    title,
    description,
    onClose,
}: {
    title?: string
    description?: string
    onClose: () => void
}) {
    const mutedColor = useThemeColor('muted')
    const side = useContext(SheetSideContext)
    const room = useSurfaceRoom()
    // For a finger the target is 44 pt. Its negative margins give it the room of the small one, so no header grows:
    // on a short screen the content of a sheet has no room to lose. `hitSlop` does nothing on web
    const close = useCoarsePointer()
        ? 'h-11 w-11 items-center justify-center -mt-3.5 -mr-4 -mb-3 -ml-3'
        : 'p-0.5 -mr-1 -mt-0.5'
    if (!title || room === 'tiny') return null
    const isSmall = room === 'small'
    // A bottom sheet's drag handle sits above the title; a top sheet's handle is
    // at the far end, so the title needs its own room below the screen edge.
    const paddingTop = side === 'top' ? 'pt-4' : 'pt-1'
    const padding = isSmall ? 'pt-2 pb-1' : `${paddingTop} pb-3`
    return (
        <View className={`flex-row items-start gap-3 px-5 ${padding}`}>
            <View className="flex-1 gap-1">
                <Text className="text-[16px] font-semibold text-foreground">{title}</Text>
                <SheetDescription text={isSmall ? undefined : description} />
            </View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                hitSlop={8}
                className={`rounded-md hover:bg-foreground/10 ${close}`}
            >
                <X size={16} color={mutedColor} strokeWidth={2.2} />
            </Pressable>
        </View>
    )
}

function SheetDescription({ text }: { text?: string }) {
    if (!text) return null
    return <Text className="text-[13px] text-muted-foreground">{text}</Text>
}

/**
 * The part that scrolls once the sheet reaches its cap.
 *
 * Content is STRETCHED to the sheet's full width. A sheet is as wide as the
 * screen, but the surfaces that become one — a Popover, a Menu, a Dialog —
 * are often authored around a popover's narrow measured box, and a body laid
 * out at that intrinsic width leaves a phone-width sheet mostly empty with its
 * content hugging the left edge. Stretching makes filling the default, so a
 * body only has to opt OUT (see `usePopoverContext().isSheet`) rather than
 * every caller having to remember to opt in.
 */
function SheetBody({
    children,
    contentClassName,
    testID,
}: {
    children: ReactNode
    contentClassName?: string
    testID?: string
}) {
    const scrollRef = useRef<ScrollViewInstance>(null)
    useShowsField(scrollRef)
    return (
        <ScrollView
            ref={scrollRef}
            testID={testID}
            bounces={false}
            keyboardShouldPersistTaps="handled"
            className="grow-0 shrink"
            contentContainerClassName={contentClassName ?? 'px-5 pb-5 gap-3'}
            contentContainerStyle={sheetBodyContentStyle}
        >
            {children}
        </ScrollView>
    )
}

/**
 * Cross-axis stretch for the scrolled content, so children fill the sheet's
 * width instead of sizing to themselves. Exported for the unit test, which
 * runs against the react-native stub and so has no computed layout to read.
 */
const sheetBodyContentStyle = { alignItems: 'stretch' } as const

/**
 * The button row, pinned under the body — above the home indicator when the
 * sheet rests on the bottom edge, unless the surface already pads for it.
 */
function SheetFooter({ children, className }: { children: ReactNode; className?: string }) {
    const insets = useDeviceInsets()
    const side = useContext(SheetSideContext)
    const surfacePadsBottomInset = useContext(SheetPadsBottomInsetContext)
    const clearsHomeIndicator = side === 'bottom' && !surfacePadsBottomInset
    const isFull = useSurfaceRoom() === 'full'
    const base = isFull ? 12 : 4
    const paddingBottom = clearsHomeIndicator ? Math.max(base, insets.bottom) : base
    return (
        <View
            className={`flex-row justify-end items-center gap-2 px-5 ${isFull ? 'pt-3' : 'pt-1'} border-t border-border ${className ?? ''}`}
            style={{ paddingBottom }}
        >
            {children}
        </View>
    )
}

const Sheet = Object.assign(SheetRoot, { Body: SheetBody, Footer: SheetFooter })

export type { SheetProps }
export { Sheet, sheetBodyContentStyle }
