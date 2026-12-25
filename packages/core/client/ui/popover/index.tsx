import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import {
    moveFocusIn,
    OverlayPortal,
    useLayerFocus,
    useOverlayLayer,
} from '@tinycld/core/client/ui/overlay'
import { AbandonedProvider } from '@tinycld/core/client/ui/overlay/covered'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { useBlurOnClose } from '@tinycld/core/client/ui/overlay/hold-native-focus'
import { useSurfaceKeys } from '@tinycld/core/client/ui/overlay/surface-keys'
import { useSurfaceShadow } from '@tinycld/core/client/ui/overlay/surface-shadow'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { useIsSheet } from '@tinycld/core/client/ui/overlay/use-is-sheet'
import { Sheet, type SheetSide } from '@tinycld/core/client/ui/sheet'
import React, {
    createContext,
    type ReactElement,
    type ReactNode,
    type RefObject,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react'
import { flushSync } from 'react-dom'
import {
    type LayoutChangeEvent,
    type ModalProps,
    Platform,
    Pressable,
    Modal as RNModal,
    ScrollView,
    StyleSheet,
    View,
    type ViewInstance,
} from 'react-native'
import { type Placement, placePopover, type Rect, type Size, sheetSideForAnchor } from './place'
import { triggerName } from './trigger-name'

// The default of React Native is portrait only, and iOS then turns the whole app to portrait
const ALL_ORIENTATIONS: ModalProps['supportedOrientations'] = [
    'portrait',
    'portrait-upside-down',
    'landscape',
    'landscape-left',
    'landscape-right',
]

export type PopoverPresentation = 'auto' | 'popover' | 'sheet'

/** A trigger's ref, or a point (a right-click, a long press) in window coordinates. */
export type PopoverAnchor = RefObject<ViewInstance | null> | { x: number; y: number }

interface PopoverContextValue {
    isOpen: boolean
    close: () => void
    /** True when the surface is a bottom sheet rather than an anchored box. */
    isSheet: boolean
    /** The surface's box in window coordinates, once placed. Submenus anchor off it. */
    surfaceRect: Rect | null
    /** Web: the node a submenu portals into — a sibling of the scroll region, at the surface's origin. */
    subSlot: HTMLElement | null
    /** The surface's DOM node on web, for roving focus. */
    surfaceNode: () => HTMLElement | null
    /**
     * Web: moves the focus back to the trigger (or, when the trigger takes no
     * focus, to what held it when the surface opened). A menu row calls it
     * before its action, because the row leaves the page as the surface closes:
     * a dialog the action opens would otherwise find the focus on the page body
     * and hand it back there. A no-op in a sheet, which holds the page inert.
     */
    focusTrigger: () => void
}

const PopoverContext = createContext<PopoverContextValue | null>(null)

export function usePopoverContext(): PopoverContextValue {
    const ctx = useContext(PopoverContext)
    if (!ctx) throw new Error('This component must be rendered inside a Popover or Menu')
    return ctx
}

export interface PopoverProps {
    /**
     * The element that opens the surface. Cloned with `onPress` and a ref, so
     * it must accept both (a Pressable, or a component that forwards them).
     */
    trigger?: ReactElement
    /** For a controlled surface with no trigger of its own: where to anchor. */
    anchor?: PopoverAnchor
    isOpen?: boolean
    onOpenChange?: (open: boolean) => void
    /** Close when the path changes (the default). See Dialog's `closesOnNavigate`. */
    closesOnNavigate?: boolean
    placement?: Placement
    /** `auto` is a sheet on the mobile breakpoint and a popover elsewhere. */
    presentation?: PopoverPresentation
    /**
     * A fixed width for the surface; otherwise it fits its content, at least
     * 200 wide. POPOVER MODE ONLY — a sheet is as wide as the screen, and this
     * is ignored there. A body that needs a fixed width in a popover and a
     * fluid one in a sheet reads `usePopoverContext().isSheet` and drops its
     * own width, the way FilterPanel and the emoji grid do; do not reach for
     * this prop to size sheet content.
     */
    width?: number
    /** Title of the sheet the surface becomes on a phone. */
    title?: string
    /**
     * The name for a screen reader. Default: `title`, then the name of the `trigger` as far as its props give it (see
     * trigger-name.ts). A surface with an `anchor` and no title needs it.
     */
    label?: string
    /**
     * The edge that sheet rests on. Defaults to the edge NEAREST THE TRIGGER,
     * derived from the measured anchor: a trigger in the top half of the
     * viewport gets a top sheet, one in the bottom half a bottom sheet. Pass a
     * side to override that.
     */
    sheetSide?: SheetSide
    /** Padding of the sheet's scrolled content. */
    sheetContentClassName?: string
    className?: string
    testID?: string
    /** ARIA role of the surface. A Menu passes `menu`. */
    role?: 'menu' | 'dialog'
    /** Web keydown on the surface — a Menu's roving focus. */
    onKeyDown?: (event: KeyboardEvent) => void
    /** `trap` keeps Tab inside (a picker with fields); `none` for a Menu, whose focus roves. */
    focus?: 'trap' | 'none'
    /**
     * Let presses fall THROUGH the surface to whatever is beneath it.
     *
     * For a surface that is purely informational and follows the pointer — a
     * hover tooltip. Such a surface is placed against the very element the
     * pointer is on, so an interactive one lands between a press and its
     * release: the element under it receives pointerdown, the surface appears,
     * and mouseup is delivered to the surface instead. The press never
     * completes and the control silently does nothing.
     *
     * Leave this alone for anything with its own controls; a menu, a picker
     * and a form all need the presses this gives away.
     */
    pointerTransparent?: boolean
    children: ReactNode
}

/**
 * An anchored surface: measured against its trigger or a point, placed by
 * `placePopover`, capped to the room on its side and scrolling inside it,
 * dismissed by an outside press, Escape or the Android back button. On the
 * mobile breakpoint it is a Sheet with the same children.
 */
export function Popover({
    trigger,
    anchor,
    isOpen: controlledOpen,
    onOpenChange,
    closesOnNavigate = true,
    placement = 'bottom-start',
    presentation = 'auto',
    width,
    title,
    label = title ?? triggerName(trigger),
    sheetSide,
    sheetContentClassName,
    className,
    testID,
    role,
    onKeyDown,
    focus = 'trap',
    pointerTransparent = false,
    children,
}: PopoverProps) {
    const [internalOpen, setInternalOpen] = useState(false)
    const isControlled = controlledOpen !== undefined
    const isOpen = controlledOpen ?? internalOpen
    const setOpen = useCallback(
        (next: boolean) => {
            if (!isControlled) setInternalOpen(next)
            onOpenChange?.(next)
        },
        [isControlled, onOpenChange]
    )
    const close = useCallback(() => setOpen(false), [setOpen])
    const triggerRef = useRef<ViewInstance | null>(null)
    const isSheet = useIsSheet(presentation, isOpen)

    const triggerElement = useTriggerElement(trigger, triggerRef, isOpen, setOpen)
    const resolvedAnchor: PopoverAnchor = anchor ?? triggerRef
    const derivedSide = useSheetSide(resolvedAnchor, isSheet && isOpen)
    const { isAbandoned, watcher } = useCloseOnNavigate(isOpen, close, closesOnNavigate)

    if (isSheet) {
        return (
            <>
                {triggerElement}
                {watcher}
                <AbandonedProvider value={isAbandoned}>
                    <Sheet
                        isOpen={isOpen}
                        onClose={close}
                        // The hook above asks for it
                        closesOnNavigate={false}
                        title={title}
                        label={label}
                        side={sheetSide ?? derivedSide}
                        onKeyDown={onKeyDown}
                        testID={testID}
                    >
                        <PopoverContext.Provider value={SHEET_CONTEXT(isOpen, close)}>
                            <Sheet.Body contentClassName={sheetContentClassName ?? 'px-4 pb-4'}>
                                <SheetContent role={role} label={label}>
                                    {children}
                                </SheetContent>
                            </Sheet.Body>
                        </PopoverContext.Provider>
                    </Sheet>
                </AbandonedProvider>
            </>
        )
    }

    return (
        <>
            {triggerElement}
            {watcher}
            <PopoverLayer
                // Not hidden as a Dialog: its native Modal has no content while it does not show
                isVisible={isOpen && !isAbandoned}
                anchor={resolvedAnchor}
                placement={placement}
                width={width}
                className={className}
                testID={testID}
                role={role}
                label={label}
                onKeyDown={onKeyDown}
                focus={focus}
                pointerTransparent={pointerTransparent}
                close={close}
            >
                {children}
            </PopoverLayer>
        </>
    )
}

/** The sheet itself is a dialog, so the rows of a Menu need an element with its role around them. */
function SheetContent({
    role,
    label,
    children,
}: {
    role: PopoverProps['role']
    label: string | undefined
    children: ReactNode
}) {
    if (role !== 'menu') return children
    return (
        <View role="menu" aria-label={label}>
            {children}
        </View>
    )
}

/**
 * The edge a sheet should rest on, measured from the trigger it opened from.
 *
 * Falls back to `bottom` — the edge a thumb reaches — while the anchor is
 * unmeasured or when there is no anchor at all. Measurement runs on open only:
 * a sheet is a full-width surface, so unlike a popover it has nothing to
 * re-place when the window resizes, and re-deriving the side mid-life would
 * flip a sheet across the screen while the user is reading it.
 */
function useSheetSide(anchor: PopoverAnchor, isActive: boolean): SheetSide {
    const [side, setSide] = useState<SheetSide>('bottom')
    // Read through a ref, not a subscription: the side is decided once per
    // open, so tracking the height would re-run this on every resize frame
    // and could flip an open sheet across the screen mid-read.
    const viewportHeightRef = useRef(0)
    viewportHeightRef.current = useWindowSizeStore(s => s.height)

    useLayoutEffect(() => {
        if (!isActive) return
        const height = viewportHeightRef.current
        if (isPoint(anchor)) {
            setSide(sheetSideForAnchor({ x: anchor.x, y: anchor.y, width: 0, height: 0 }, height))
            return
        }
        const node = anchor.current
        if (!node) return
        if (Platform.OS === 'web') {
            const rect = (node as unknown as HTMLElement).getBoundingClientRect()
            setSide(
                sheetSideForAnchor(
                    { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
                    height
                )
            )
            return
        }
        node.measureInWindow((x, y, w, h) => {
            setSide(sheetSideForAnchor({ x, y, width: w, height: h }, height))
        })
    }, [isActive, anchor])

    return side
}

function SHEET_CONTEXT(isOpen: boolean, close: () => void): PopoverContextValue {
    return {
        isOpen,
        close,
        isSheet: true,
        surfaceRect: null,
        subSlot: null,
        surfaceNode: () => null,
        focusTrigger: () => {},
    }
}

// Native skips it: there `focus()` is not a no-op (it sends the view a focus
// command), and the page-body fallback it guards against is a browser behavior.
function focusOpener(anchor: PopoverAnchor, opener: HTMLElement | null) {
    if (Platform.OS !== 'web') return
    const trigger = isPoint(anchor) ? null : (anchor.current as unknown as HTMLElement | null)
    if (trigger && trigger.tabIndex >= 0) {
        trigger.focus()
        return
    }
    if (opener?.isConnected && opener !== document.body) opener.focus()
}

type PressableChildProps = { onPress?: (e: unknown) => void; ref?: React.Ref<ViewInstance> }

/**
 * The trigger, cloned with the anchor ref and a composed `onPress` that
 * toggles the surface. Cloning rather than wrapping: a wrapper Pressable
 * swallows the child's touches on native, and a wrapper div on web is a
 * static element with a click handler. The child is always handed an
 * `onPress`, because a trigger may branch on that prop to decide whether it
 * is interactive at all (a value can render as inert text without
 * one). The anchor ref is merged with the child's own ref rather than
 * replacing it, so the trigger's owner can still reach the same element (a
 * SelectInput focuses it on mount).
 */
function useTriggerElement(
    trigger: ReactElement | undefined,
    triggerRef: React.MutableRefObject<ViewInstance | null>,
    isOpen: boolean,
    setOpen: (next: boolean) => void
): ReactNode {
    const isOpenRef = useRef(isOpen)
    isOpenRef.current = isOpen
    const toggle = useCallback(() => setOpen(!isOpenRef.current), [setOpen])
    const child = trigger as ReactElement<PressableChildProps> | undefined
    const ref = useMergedRef(triggerRef, child?.props.ref)

    if (!child) return null
    const childOnPress = child.props.onPress
    return React.cloneElement(child, {
        ref,
        onPress: (e: unknown) => {
            childOnPress?.(e)
            toggle()
        },
    })
}

// Stable while both refs are, so React does not detach and re-attach an
// unchanged trigger on every render. Returns a cleanup (React 19), so where
// React calls it (native) a child callback ref's own cleanup runs. On web,
// react-native-web's ref merge drops the cleanup and calls with null, which
// this also handles.
function useMergedRef(
    own: React.MutableRefObject<ViewInstance | null>,
    other: React.Ref<ViewInstance> | undefined
) {
    return useCallback(
        (node: ViewInstance | null) => {
            own.current = node
            const cleanup = typeof other === 'function' ? other(node) : undefined
            if (other && typeof other !== 'function') other.current = node
            return () => {
                own.current = null
                if (typeof cleanup === 'function') cleanup()
                else if (typeof other === 'function') other(null)
                else if (other) other.current = null
            }
        },
        [own, other]
    )
}

interface PopoverLayerProps {
    isVisible: boolean
    anchor: PopoverAnchor
    placement: Placement
    width?: number
    className?: string
    testID?: string
    role?: PopoverProps['role']
    label?: string
    onKeyDown?: PopoverProps['onKeyDown']
    focus: 'trap' | 'none'
    pointerTransparent?: boolean
    close: () => void
    children: ReactNode
}

function PopoverLayer(props: PopoverLayerProps) {
    if (!props.isVisible) return null
    return <OpenPopoverLayer {...props} />
}

function isPoint(anchor: PopoverAnchor): anchor is { x: number; y: number } {
    return 'x' in anchor
}

function OpenPopoverLayer({
    anchor,
    placement,
    width,
    className,
    testID,
    role,
    label,
    onKeyDown,
    focus,
    pointerTransparent,
    close,
    children,
}: PopoverLayerProps) {
    const viewportWidth = useWindowSizeStore(s => s.width)
    const viewportHeight = useWindowSizeStore(s => s.height)
    const [measured, setMeasured] = useState<{ anchor: Rect; viewport: Size } | null>(null)
    const [size, setSize] = useState<Size | null>(null)
    const [surfaceRect, setSurfaceRect] = useState<Rect | null>(null)
    const [subSlot, setSubSlot] = useState<HTMLElement | null>(null)
    // State from a callback ref: the surface mounts inside the host a commit
    // after this component does, and effects keyed on it must run then.
    const [surfaceNode, setSurfaceNode] = useState<ViewInstance | null>(null)
    const surfaceRef = useRef<ViewInstance | null>(null)
    const setSurfaceRef = useCallback((node: ViewInstance | null) => {
        surfaceRef.current = node
        setSurfaceNode(node)
    }, [])

    // Measure the anchor before first paint, on open and again on resize. A
    // menu opened from the keyboard or by a parent flipping `isOpen` never
    // touched its trigger, so the measurement cannot live in a click handler.
    // A layout effect keyed on the viewport, not a listener on its store: a
    // resize that crosses a breakpoint re-renders the page around the trigger,
    // and the store's listeners run before React commits that render, so a
    // listener measured the trigger where it was. This runs after that commit.
    // The anchor is kept with the viewport it was measured in, so placement
    // never pairs a new viewport with an old anchor.
    useLayoutEffect(() => {
        const viewport = { width: viewportWidth, height: viewportHeight }
        if (isPoint(anchor)) {
            setMeasured({
                anchor: {
                    x: anchor.x,
                    y: anchor.y,
                    width: 0,
                    height: 0,
                },
                viewport,
            })
            return
        }
        const node = anchor.current
        if (!node) return
        if (Platform.OS === 'web') {
            const rect = (node as unknown as HTMLElement).getBoundingClientRect()
            setMeasured({
                anchor: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
                viewport,
            })
            return
        }
        node.measureInWindow((x, y, w, h) => {
            setMeasured({
                anchor: { x, y, width: w, height: h },
                viewport,
            })
        })
    }, [anchor, viewportWidth, viewportHeight])

    // What held the focus as the surface opened, read before the surface's
    // own focus handling (a passive effect) moves it.
    const openerRef = useRef<HTMLElement | null>(null)
    useLayoutEffect(() => {
        if (Platform.OS === 'web') openerRef.current = document.activeElement as HTMLElement | null
    }, [])
    const focusTrigger = useCallback(() => focusOpener(anchor, openerRef.current), [anchor])

    const updateSize = useCallback((w: number, h: number) => {
        setSize(prev => (prev?.width === w && prev.height === h ? prev : { width: w, height: h }))
    }, [])
    const onContentLayout = useCallback(
        (e: LayoutChangeEvent) =>
            updateSize(e.nativeEvent.layout.width, e.nativeEvent.layout.height),
        [updateSize]
    )
    // State, not a ref: on web the content View is portaled through
    // OverlayPortal, which renders nothing until its host's DOM node exists
    // and re-mounts the content when the target host changes (a sheet opens
    // or closes under the popover), so the node can arrive or change after
    // this layer's first commit, and the observer must follow it.
    const [contentNode, setContentNode] = useState<ViewInstance | null>(null)
    // On web, react-native-web delivers onLayout late (its own ResizeObserver
    // callback is batched), so content that grew after the open (a picker's
    // options from a live query) was painted for a frame at the top placed for
    // its old size. That frame covered the resting pointer, and the option
    // under it took the focus from the picker's search field. A browser
    // delivers ResizeObserver callbacks after layout and before paint, so
    // committing the new size synchronously there re-places the surface before
    // the grown content is painted. Measured as onLayout measures (offset
    // size), so the late onLayout that follows changes nothing. Native has no
    // resting pointer and keeps onLayout alone.
    useLayoutEffect(() => {
        if (Platform.OS !== 'web' || typeof ResizeObserver === 'undefined') return
        // On web, react-native-web's host instance is the DOM node itself.
        const node = contentNode as unknown as HTMLElement | null
        if (!node) return
        const observer = new ResizeObserver(() => {
            flushSync(() => updateSize(node.offsetWidth, node.offsetHeight))
        })
        observer.observe(node)
        return () => observer.disconnect()
    }, [contentNode, updateSize])

    // The hook can give a new object in each render, and a new place in each render would not end
    const { top, right, bottom, left } = useDeviceInsets()
    const placed = useMemo(
        () =>
            measured
                ? placePopover({
                      anchor: measured.anchor,
                      size,
                      viewport: measured.viewport,
                      placement,
                      insets: { top, right, bottom, left },
                  })
                : null,
        [measured, size, placement, top, right, bottom, left]
    )

    // Publish where the surface landed, for submenus. After the position is
    // applied, so the rect is the post-reflow one.
    useLayoutEffect(() => {
        if (!placed || !size) return
        const node = surfaceNode
        if (!node) return
        if (Platform.OS === 'web') {
            const rect = (node as unknown as HTMLElement).getBoundingClientRect()
            setSurfaceRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
            return
        }
        node.measureInWindow((x, y, w, h) => {
            if (w > 0 && h > 0) setSurfaceRect({ x, y, width: w, height: h })
        })
    }, [placed, size, surfaceNode])

    const anchorNode = useCallback(
        () => (isPoint(anchor) ? null : (anchor.current as unknown as Node | null)),
        [anchor]
    )
    useOverlayLayer({
        isOpen: true,
        nodes: () => [surfaceRef.current as unknown as Node | null, anchorNode()],
        onDismiss: close,
        // RN Modal's onRequestClose already answers the Android back button.
        dismissOnEscape: Platform.OS === 'web',
    })
    useLayerFocus({
        isActive: true,
        container: surfaceNode as unknown as HTMLElement | null,
        trap: focus === 'trap',
        leavesFocus: pointerTransparent,
    })
    // For a sheet that opens above it. On native it has a window of its own, which is above all hosts and hides the rest
    // from a screen reader by itself. A tooltip covers nothing: the page below it stays in use.
    useFrontLayer(Platform.OS === 'web' && !pointerTransparent, 'root')
    useBlurOnClose(true, surfaceNode)
    // On web an unplaced surface is `visibility: hidden`, where focus() does
    // nothing, so the open's focus-in (above) and an `autoFocus` input's mount
    // focus are lost in a browser; move the focus in again once the surface
    // shows (moveFocusIn picks the input marked by autoFocusDataSet first). It
    // also ran on open, for an environment with no layout, where the surface
    // never shows.
    const isShown = Boolean(placed && size)
    useEffect(() => {
        if (Platform.OS !== 'web' || !isShown || pointerTransparent) return
        const node = surfaceNode as unknown as HTMLElement | null
        if (node) moveFocusIn(node)
    }, [isShown, surfaceNode, pointerTransparent])

    useSurfaceKeys(surfaceNode, onKeyDown)

    const setSlotRef = useCallback((node: ViewInstance | null) => {
        if (Platform.OS !== 'web') return
        setSubSlot((node as unknown as HTMLElement | null) ?? null)
    }, [])

    const context = useMemo<PopoverContextValue>(
        () => ({
            isOpen: true,
            close,
            isSheet: false,
            surfaceRect,
            subSlot,
            surfaceNode: () =>
                Platform.OS === 'web'
                    ? (surfaceRef.current as unknown as HTMLElement | null)
                    : null,
            focusTrigger,
        }),
        [close, surfaceRect, subSlot, focusTrigger]
    )

    const shadow = useSurfaceShadow(8)
    const surfaceStyle = {
        position: 'absolute' as const,
        top: placed?.top ?? 0,
        left: placed?.left ?? 0,
        maxHeight: placed?.maxHeight,
        maxWidth: placed?.maxWidth,
        width,
        // Invisible until measured and placed, so the first frame never shows
        // the surface at the origin.
        opacity: isShown ? 1 : 0,
    }
    // On web, opacity 0 alone still lays the surface out where clicks, screen
    // readers and visibility checks reach it at its unplaced spot. `visibility:
    // hidden` keeps its layout box, so the content is still measured. Native
    // keeps opacity alone: it has no resting pointer and no `visibility` style.
    const surfaceClassName = `${SURFACE_CLASS} ${isShown ? '' : 'web:invisible'} ${className ?? ''}`

    const surface = (
        <PopoverContext.Provider value={context}>
            <View
                ref={setSurfaceRef}
                testID={testID}
                role={role}
                // An element with no role takes no name
                aria-label={role ? label : undefined}
                tabIndex={-1}
                pointerEvents={pointerTransparent ? 'none' : 'auto'}
                className={surfaceClassName}
                style={[shadow, surfaceStyle]}
            >
                {/* Measurement sits on the scroll CONTENT: placement derives
                    maxHeight from the natural size, and measuring the already
                    clamped outer box would feed its own cap back in. */}
                <ScrollView
                    bounces={false}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={SCROLL_CONTENT_STYLE}
                >
                    <View ref={setContentNode} onLayout={onContentLayout}>
                        {children}
                    </View>
                </ScrollView>
                {/* Where a submenu renders: a sibling of the ScrollView (which
                    clips and traps anything drawn outside its box), pinned to
                    the surface's origin so the submenu's offsets are measured
                    from the corner its math assumes. */}
                <View ref={setSlotRef} pointerEvents="box-none" style={SUB_SLOT_STYLE} />
            </View>
        </PopoverContext.Provider>
    )

    // No shortcut-scope bridge here, on purpose: a popover or menu does not
    // take the keyboard from the screen the way a dialog does. The `j` of a
    // list still moves the focus ring while a picker is open (and closes
    // it); a menu's own keys are handled on its surface. Escape is the
    // engine's capture-phase listener, which needs no scope.
    if (Platform.OS === 'web') {
        return <OverlayPortal>{surface}</OverlayPortal>
    }

    // A full-screen, transparent, status-bar-translucent Modal: the one native
    // container that stacks above every host, shares measureInWindow's
    // coordinates (the Android app is edge-to-edge, so both start at the true
    // top of the screen), and gives the backdrop something to catch outside taps on.
    const modal = (
        <RNModal
            transparent
            statusBarTranslucent
            visible
            animationType="none"
            onRequestClose={close}
            supportedOrientations={ALL_ORIENTATIONS}
        >
            <Pressable
                style={StyleSheet.absoluteFill}
                onPress={close}
                accessible={false}
                importantForAccessibility="no"
            />
            {surface}
        </RNModal>
    )
    // The host keeps it until the blur of its field is sent (`afterBlur`). Not on iOS: a Modal there must be inside the
    // Modal that it opens from.
    return Platform.OS === 'android' ? <OverlayPortal>{modal}</OverlayPortal> : modal
}

const SURFACE_CLASS = 'min-w-[200px] border border-border bg-background rounded-lg py-1'
const SCROLL_CONTENT_STYLE = { flexGrow: 1 } as const
const SUB_SLOT_STYLE = { position: 'absolute', top: 0, left: 0, width: 0, height: 0 } as const

export type { SheetSide } from '@tinycld/core/client/ui/sheet'
export { type Placement, placePopover, placeSubmenu, type Rect, type Size } from './place'
