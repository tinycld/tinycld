'use client'
import { createModal as createDrawer } from '@gluestack-ui/core/modal/creator'
import {
    OverlayProvider as DrawerPortalProvider,
    ExitAnimationContext,
} from '@gluestack-ui/core/overlay/creator'
import { mergeRefs } from '@gluestack-ui/utils/common'
import type { VariantProps } from '@gluestack-ui/utils/nativewind-utils'
import { tva, useStyleContext, withStyleContext } from '@gluestack-ui/utils/nativewind-utils'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { AbandonedScope, HIDDEN } from '@tinycld/core/client/ui/overlay/abandoned-scope'
import {
    useCarriedValues,
    withCarriedValues,
} from '@tinycld/core/client/ui/overlay/carried-contexts'
import { useErrorRelay } from '@tinycld/core/client/ui/overlay/error-relay'
import { useExitLimit } from '@tinycld/core/client/ui/overlay/exit-limit'
import { BACKDROP_PROPS, backdropName, useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { LayerFocusHolder } from '@tinycld/core/client/ui/overlay/focus-holder'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import {
    blurNativeInside,
    useBlurOnClose,
    useHoldNativeFocusOut,
} from '@tinycld/core/client/ui/overlay/hold-native-focus'
import { OverlayPortal } from '@tinycld/core/client/ui/overlay/host'
import {
    useOverlayLayer,
    wasConsumedByLayerDismissal,
} from '@tinycld/core/client/ui/overlay/layer-stack'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { useSwipeToDismiss } from '@tinycld/core/client/ui/swipe-dismiss'
import React from 'react'
import {
    type GestureResponderEvent,
    Platform,
    Pressable,
    ScrollView,
    View,
    type ViewInstance,
} from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, {
    Easing,
    FadeIn,
    FadeOut,
    SlideInDown,
    SlideInLeft,
    SlideInRight,
    SlideInUp,
    SlideOutDown,
    SlideOutLeft,
    SlideOutRight,
    SlideOutUp,
} from 'react-native-reanimated'
import { DrawerCloseContext, DrawerOverlayContext, useDrawerClose } from './overlay-context'

const SCOPE = 'MODAL'

const EXIT_MS = 200
const BACKDROP_EXIT_MS = 150

// How a Drawer appears. `overlay` (the default) is a modal panel over the
// screen, with a backdrop that dismisses it. `inline` is a non-modal panel that
// takes its place in the layout beside the content, so the content behind it
// stays usable: the caller renders the Drawer where the panel belongs (e.g. as
// the last child of a flex row). An inline Drawer has no backdrop, no portal,
// no Escape handling and no swipe to dismiss; only its close button and the
// caller close it. The sub-components are the same in both, so one screen can
// switch between them (inline on a wide screen, overlay on a phone).
export type DrawerPresentation = 'overlay' | 'inline'

const DrawerPresentationContext = React.createContext<DrawerPresentation>('overlay')

// A Drawer is always given onClose in practice; the fallback only keeps the
// gesture hook's contract total, since a drag that cannot dismiss still has to
// spring back rather than throw.
const NOOP = () => {}

const RootComponent = withStyleContext(View, SCOPE)

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
const AnimatedView = Animated.createAnimatedComponent(View)

// GlueStack's OverlayAnimatePresence drives its exit handshake via the
// react-native `Animated` API with useNativeDriver:true, whose start() callback
// never fires under react-native-web. That leaves the overlay's outer container
// mounted (display:flex) and the drawer node in the DOM AFTER onClose() runs and
// isOpen flips false — so the backdrop keeps intercepting clicks even though the
// drawer is "closed". This shim renders children as-is (our enter/exit
// animations live on Backdrop/Content via Reanimated props) and flips `exited`
// in the ExitAnimationContext whenever children go null, letting the Overlay
// unmount immediately on close.
const AnimatePresenceShim = React.forwardRef<unknown, { children?: React.ReactNode }>(
    function AnimatePresenceShim({ children }, _ref) {
        const { setExited } = React.useContext(ExitAnimationContext)
        const isPresent = children != null
        React.useEffect(() => {
            setExited(!isPresent)
        }, [isPresent, setExited])
        return <>{children}</>
    }
)

const UIDrawer = createDrawer({
    Root: RootComponent,
    Backdrop: AnimatedPressable,
    Content: AnimatedView,
    Body: ScrollView,
    CloseButton: Pressable,
    Footer: View,
    Header: View,
    AnimatePresence: AnimatePresenceShim as React.ComponentType<{ children?: React.ReactNode }>,
})

const drawerStyle = tva({
    base: 'w-full h-full web:pointer-events-none relative',
    variants: {
        size: {
            sm: '',
            md: '',
            lg: '',
            full: '',
        },
        anchor: {
            left: 'items-start',
            right: 'items-end',
            top: 'justify-start',
            bottom: 'justify-end',
        },
    },
})

const drawerBackdropStyle = tva({
    base: 'absolute left-0 top-0 right-0 bottom-0 web:cursor-default',
})

// Side drawers take 80% of the viewport, capped at 32rem (~512px) on wide
// screens, regardless of the `size` prop. The 80% floor (rather than the old
// 60%) gives phones a usable reading width — at 60% a help topic on a 375px
// device only got ~225px. Keeping the width consistent across view/edit/create
// modes prevents the content from jumping when the inner subview changes.
// Vertical drawers (top/bottom) keep height scaling per `size`. Use
// `size="full"` for an edge-to-edge drawer.
// Base padding (`p-6` = 24px) is applied via inline style in DrawerContent so
// the device safe-area inset can be *added* to it per edge — an inline padding
// value would otherwise fully override a className padding, zeroing the base on
// non-notch platforms.
const drawerContentStyle = tva({
    base: 'bg-background shadow-hard-5 absolute',
    parentVariants: {
        size: {
            sm: '',
            md: '',
            lg: '',
            full: '',
        },
        anchor: {
            left: 'h-full border-r border-border/80 w-[80%] max-w-[32rem]',
            right: 'h-full border-l border-border/80 w-[80%] max-w-[32rem]',
            top: 'w-full border-b border-border/80 rounded-b-xl',
            bottom: 'w-full border-t border-border/80 rounded-t-xl',
        },
    },
    parentCompoundVariants: [
        {
            size: 'sm',
            anchor: 'top',
            class: 'h-1/4',
        },
        {
            size: 'sm',
            anchor: 'bottom',
            class: 'h-1/4',
        },
        {
            size: 'md',
            anchor: 'top',
            class: 'h-1/2',
        },
        {
            size: 'md',
            anchor: 'bottom',
            class: 'h-1/2',
        },
        {
            size: 'lg',
            anchor: 'top',
            class: 'h-3/4',
        },
        {
            size: 'lg',
            anchor: 'bottom',
            class: 'h-3/4',
        },
        {
            size: 'full',
            anchor: 'left',
            class: 'w-full max-w-full',
        },
        {
            size: 'full',
            anchor: 'right',
            class: 'w-full max-w-full',
        },
        {
            size: 'full',
            anchor: 'top',
            class: 'h-full',
        },
        {
            size: 'full',
            anchor: 'bottom',
            class: 'h-full',
        },
    ],
})

const drawerCloseButtonStyle = tva({
    base: 'z-10 rounded-sm p-2 data-[focus-visible=true]:bg-accent web:cursor-pointer web:outline-0 data-[hover=true]:bg-accent/50',
})

const drawerHeaderStyle = tva({
    base: 'justify-between items-center flex-row pb-4',
})

const drawerBodyStyle = tva({
    base: 'mt-4',
    variants: {
        // An inline panel is as tall as the row it sits in, so its body takes
        // the rest of the panel and scrolls inside it.
        presentation: {
            overlay: 'shrink-0',
            inline: 'flex-1',
        },
    },
})

const drawerFooterStyle = tva({
    base: 'flex-col-reverse gap-2 sm:flex-row sm:justify-end pt-4',
})

// An inline Drawer sits in the layout, so it is only as big as its panel. The
// panel keeps a fixed width rather than the overlay's 80%: it shares the row
// with the content, which takes what is left — so it is narrower on a window
// with little room to spare.
const inlineDrawerStyle = tva({
    base: 'relative',
    variants: {
        anchor: {
            left: 'h-full',
            right: 'h-full',
            top: 'w-full',
            bottom: 'w-full',
        },
    },
})

const inlineDrawerContentStyle = tva({
    base: 'bg-background',
    variants: {
        anchor: {
            left: 'h-full w-80 xl:w-96 border-r border-border/80',
            right: 'h-full w-80 xl:w-96 border-l border-border/80',
            top: 'w-full border-b border-border/80',
            bottom: 'w-full border-t border-border/80',
        },
    },
})

type IDrawerProps = React.ComponentProps<typeof UIDrawer> &
    VariantProps<typeof drawerStyle> & {
        className?: string
        presentation?: DrawerPresentation
        /**
         * Close when the path changes (the default). While `onClose` refuses,
         * the drawer is hidden. A drawer its route owns passes false: it leaves
         * with its route, and its onClose may navigate, so a close on the URL
         * change would navigate a second time.
         */
        closesOnNavigate?: boolean
        /**
         * Moves the focus when an overlay drawer closes, in place of giving it
         * back to the element that opened it. See `Dialog`.
         */
        onRestoreFocus?: () => void
    }

type IDrawerBackdropProps = React.ComponentProps<typeof UIDrawer.Backdrop> &
    VariantProps<typeof drawerBackdropStyle> & {
        className?: string
        /** The content has a close button of its own, so a screen reader does not find the backdrop as a second one. */
        hasOwnClose?: boolean
    }

type IDrawerContentProps = React.ComponentProps<typeof UIDrawer.Content> &
    VariantProps<typeof drawerContentStyle> & { className?: string; children?: React.ReactNode }

type IDrawerHeaderProps = React.ComponentProps<typeof UIDrawer.Header> &
    VariantProps<typeof drawerHeaderStyle> & { className?: string }

type IDrawerBodyProps = React.ComponentProps<typeof UIDrawer.Body> &
    VariantProps<typeof drawerBodyStyle> & { className?: string }

type IDrawerFooterProps = React.ComponentProps<typeof UIDrawer.Footer> &
    VariantProps<typeof drawerFooterStyle> & { className?: string }

type IDrawerCloseButtonProps = React.ComponentProps<typeof UIDrawer.CloseButton> &
    VariantProps<typeof drawerCloseButtonStyle> & { className?: string }

const NO_NODES = () => []

// An open overlay Drawer is a layer of the overlay stack (layer-stack.ts), so
// Escape and Android back close only the topmost layer. A Menu, Sheet or
// Dialog opened from the drawer sits above it and closes first; the next
// Escape closes the drawer; a layer open below the drawer stays open. The
// stack's one Escape listener is on `document` in the CAPTURE phase, because
// react-native-web's TextInput swallows Escape in its own handler, so a key
// pressed in a drawer field never reaches a bubble-phase listener. One
// listener for every layer means no order between listeners decides which
// layer a key closes.
//
// Not a modal layer: the app-root inert (inert-siblings.ts) keeps only the
// paths to the overlay hosts, and gluestack portals the drawer outside them
// (its PortalProvider's items), so `isModal` would make the drawer itself
// inert. Not dismissed by an outside press: the backdrop owns that, and it
// follows the same rule: it closes the drawer only while the drawer is the top
// layer and the press did not already close a layer above it
// (`backdropPress`). A panel (`isPanel`): its content belongs to the
// screen, so the shortcut system reads keys in it as if no layer were open.
//
// A drawer without onClose has nothing to close and stays out of the stack.
function useDrawerLayer(isOpen: boolean, onClose?: () => void) {
    return useOverlayLayer({
        isOpen: isOpen && onClose !== undefined,
        nodes: NO_NODES,
        onDismiss: onClose ?? NOOP,
        dismissOnOutside: false,
        dismissOnEscape: true,
        isModal: false,
        isPanel: true,
    })
}

// Takes the node of an overlay's content, for the focus. The hook runs in the
// Drawer, above gluestack's portal: it reads which element opened the drawer
// before the content mounts and an input in it takes the focus.
const DrawerContentRefContext = React.createContext<(node: HTMLElement | null) => void>(NOOP)

type BackdropPress = (event?: GestureResponderEvent) => void

// The backdrop's press handler, set by the overlay Drawer inside its portal.
// Undefined when a press on the backdrop must not close the drawer.
const DrawerBackdropPressContext = React.createContext<BackdropPress | undefined>(undefined)

// A popover opened from the drawer draws over the backdrop, so one press
// outside it gives a pointerdown that closes the popover and then a click on
// the backdrop, when the drawer is the top layer again. Both guards are needed,
// as in Dialog: `isTopLayer` for a press while the popover is still open, and
// `wasConsumedByLayerDismissal` for the click after the press that closed it.
// A second press closes the drawer.
function backdropPress(
    isTopLayer: () => boolean,
    closeOnOverlayClick: boolean,
    onClose?: () => void
): BackdropPress | undefined {
    if (!closeOnOverlayClick || !onClose) return undefined
    return event => {
        if (!isTopLayer()) return
        const native = event?.nativeEvent as { pointerId?: number } | undefined
        if (wasConsumedByLayerDismissal(native)) return
        onClose()
    }
}

const Drawer = React.forwardRef<React.ComponentRef<typeof UIDrawer>, IDrawerProps>(function Drawer(
    {
        className,
        size = 'md',
        anchor = 'left',
        presentation = 'overlay',
        closesOnNavigate = true,
        closeOnOverlayClick = true,
        onRestoreFocus,
        ...props
    },
    ref
) {
    const isInline = presentation === 'inline'
    const [contentNode, setContentNode] = React.useState<HTMLElement | null>(null)
    const { isAbandoned, watcher } = useCloseOnNavigate(
        props.isOpen,
        props.onClose,
        closesOnNavigate
    )
    // Escape belongs to whatever has focus beside an inline panel, which is
    // not modal; only an overlay claims it.
    const isLayer = props.isOpen === true && !isInline && !isAbandoned
    useLayerFocus({ isActive: isLayer, container: contentNode, onRestoreFocus })
    const { isTopLayer } = useDrawerLayer(isLayer, props.onClose)
    const onBackdropPress = backdropPress(isTopLayer, closeOnOverlayClick, props.onClose)
    const content = contentNode as unknown as ViewInstance | null
    useBlurOnClose(isLayer, content)
    useHoldNativeFocusOut(isAbandoned, content)
    const frontLayer = useFrontLayer(isLayer, 'drawer')
    const style = isAbandoned ? HIDDEN : props.style
    // Gluestack never closes an overlay Drawer by key. On web its Overlay puts
    // an Escape `keyup` listener on document.body that calls onClose whatever
    // its `isKeyboardDismissable` (@gluestack-ui/utils useBackHandler), so the
    // keyup of the Escape that closed a Menu above the drawer closed the drawer
    // too: on web it gets no onClose. `isKeyboardDismissable={false}` removes
    // its Android back handler, which closed the drawer under an open Sheet.
    // The layer stack does both now (useDrawerLayer); the backdrop and the
    // close button close through DrawerCloseContext. On native gluestack keeps
    // onClose for the VoiceOver escape gesture on the content.
    const gluestackClose = Platform.OS === 'web' ? undefined : props.onClose
    // Gluestack's portal drops the caller's contexts on every platform, so the
    // registered ones are carried as OverlayPortal carries them (carried-contexts.tsx).
    const carriedValues = useCarriedValues()
    const relayErrors = useErrorRelay()

    // Don't mount the gluestack Modal at all while closed. GlueStack's exit
    // handshake runs through RN Animated with useNativeDriver:true, whose
    // start() callback never fires under react-native-web, so `exited` never
    // flips true and the Overlay's portal layer (a full-viewport absoluteFill
    // at z-9999) lingers in the DOM after onClose() — silently intercepting
    // every click in the content area behind it (Playwright sees the target as
    // unhittable; users can't click anything until a reload). Callers keep the
    // Drawer permanently mounted and just toggle `isOpen`, so the Overlay can
    // never unmount on its own. Gating the whole tree on isOpen guarantees the overlay is gone the
    // moment the drawer closes — mirroring how PromptDialog/ConfirmDialog
    // (which return null when closed) avoid the same leak. The exit slide
    // still runs on web: Reanimated moves the content into a copy for it.
    if (!props.isOpen) return null

    if (isInline) {
        return (
            <>
                {watcher}
                <DrawerCloseContext.Provider value={props.onClose}>
                    <DrawerPresentationContext.Provider value="inline">
                        <RootComponent
                            className={inlineDrawerStyle({ anchor, class: className })}
                            context={{ size, anchor }}
                            style={isAbandoned ? HIDDEN : undefined}
                        >
                            <AbandonedScope isAbandoned={isAbandoned}>
                                {props.children}
                            </AbandonedScope>
                        </RootComponent>
                    </DrawerPresentationContext.Provider>
                </DrawerCloseContext.Provider>
            </>
        )
    }

    // The providers wrap the children, not UIDrawer: gluestack's portal renders
    // the content at its provider (PortalProvider), so a context set above
    // UIDrawer does not reach the drawer's content. Around all the children, so
    // a Sheet placed beside DrawerContent (also inside the portal) sees it too.
    const drawer = (
        <UIDrawer
            ref={ref}
            {...props}
            {...frontLayer}
            style={style}
            onClose={gluestackClose}
            closeOnOverlayClick={closeOnOverlayClick}
            isKeyboardDismissable={false}
            pointerEvents="box-none"
            className={drawerStyle({ size, anchor, class: className })}
            context={{ size, anchor }}
        >
            <DrawerCloseContext.Provider value={props.onClose}>
                <DrawerBackdropPressContext.Provider value={onBackdropPress}>
                    <DrawerContentRefContext.Provider value={setContentNode}>
                        <DrawerOverlayContext.Provider value>
                            <AbandonedScope isAbandoned={isAbandoned}>
                                {relayErrors(withCarriedValues(carriedValues, props.children))}
                            </AbandonedScope>
                        </DrawerOverlayContext.Provider>
                    </DrawerContentRefContext.Provider>
                </DrawerBackdropPressContext.Provider>
            </DrawerCloseContext.Provider>
        </UIDrawer>
    )
    return (
        <>
            {watcher}
            <DrawerPlace>{drawer}</DrawerPlace>
        </>
    )
})

/**
 * On Android the drawer is in the root host, which keeps it until the blur of its field is sent (`afterBlur`). The portal
 * of gluestack removes it in the task of the blur, and the exit animation is no help: with reduced motion there is none,
 * and it can end before a long task does.
 */
function DrawerPlace({ children }: { children: React.ReactNode }) {
    if (Platform.OS !== 'android') return children
    return (
        <OverlayPortal>
            <DrawerPortalProvider>{children}</DrawerPortalProvider>
        </OverlayPortal>
    )
}

const DrawerBackdrop = React.forwardRef<
    React.ComponentRef<typeof UIDrawer.Backdrop>,
    IDrawerBackdropProps
>(function DrawerBackdrop({ className, style, onPress, hasOwnClose = false, ...props }, ref) {
    const backgroundColor = useThemeColor('overlay-backdrop')
    const presentation = React.useContext(DrawerPresentationContext)
    const onBackdropPress = React.useContext(DrawerBackdropPressContext)
    const limitExit = useExitLimit(BACKDROP_EXIT_MS)
    const mergedRef = React.useMemo(
        () => mergeRefs([ref, limitExit as React.Ref<unknown>]),
        [ref, limitExit]
    )
    if (presentation === 'inline') return null
    // Gluestack has no onClose on web (see Drawer), so the press closes
    // through the Drawer's guarded handler (`backdropPress`). Gluestack spreads
    // these props over its own handler, so on native too it is replaced.
    const close = onPress ?? onBackdropPress
    return (
        <UIDrawer.Backdrop
            ref={mergedRef}
            entering={FadeIn.duration(200).easing(Easing.in(Easing.cubic))}
            exiting={FadeOut.duration(BACKDROP_EXIT_MS)}
            {...BACKDROP_PROPS}
            {...backdropName(hasOwnClose)}
            {...props}
            onPress={close}
            style={[{ backgroundColor }, style]}
            className={drawerBackdropStyle({
                class: className,
            })}
        />
    )
})

function enteringAnimationOf(anchor: unknown) {
    if (anchor === 'left') return SlideInLeft.duration(200).easing(Easing.in(Easing.cubic))
    if (anchor === 'right') return SlideInRight.duration(200)
    return anchor === 'top' ? SlideInUp.duration(200) : SlideInDown.duration(200)
}

function exitingAnimationOf(anchor: unknown) {
    if (anchor === 'left') return SlideOutLeft.duration(EXIT_MS)
    if (anchor === 'right') return SlideOutRight.duration(EXIT_MS)
    return anchor === 'top' ? SlideOutUp.duration(EXIT_MS) : SlideOutDown.duration(EXIT_MS)
}

const DrawerContent = React.forwardRef<
    React.ComponentRef<typeof UIDrawer.Content>,
    IDrawerContentProps
>(function DrawerContent({ className, style, ...props }, ref) {
    const { size: parentSize, anchor: parentAnchor } = useStyleContext(SCOPE)
    const insets = useDeviceInsets()
    const onClose = useDrawerClose()
    const presentation = React.useContext(DrawerPresentationContext)
    const setContentNode = React.useContext(DrawerContentRefContext)
    const node = React.useRef<ViewInstance>(null)
    const limitExit = useExitLimit(EXIT_MS)
    const mergedRef = React.useMemo(
        () =>
            mergeRefs([
                ref,
                node,
                setContentNode as React.Ref<unknown>,
                limitExit as React.Ref<unknown>,
            ]),
        [ref, setContentNode, limitExit]
    )
    // `onClose` runs at the end of the slide, and the keyboard goes with its start
    const blurField = () => {
        if (node.current) blurNativeInside(node.current)
    }

    // How far the panel must travel to clear the screen. Measured rather than
    // constant: a side drawer's width is `w-[80%] max-w-[32rem]`, so it depends
    // on the viewport and cannot be hard-coded. Seeded high so a dismissal in
    // the first frame — before onLayout has run — still leaves the screen.
    const [panelSize, setPanelSize] = React.useState(1000)
    const isHorizontalAnchor = parentAnchor === 'left' || parentAnchor === 'right'

    const { gesture, animatedStyle } = useSwipeToDismiss({
        anchor: parentAnchor,
        onClose: onClose ?? NOOP,
        onAccept: blurField,
        distance: panelSize,
    })

    // 24px base padding (was `p-6`) plus the device safe-area inset on the edges
    // the drawer reaches, so its header/body clears the status bar / notch /
    // home indicator. Side drawers span full height (top + bottom); a top drawer
    // reaches the top edge, a bottom drawer the bottom. The insets are
    // side-corrected, so a drawer anchored on the housing-free landscape edge
    // gets 0 here. On web / non-notch devices every inset is 0, leaving the
    // original 24px. The foot takes the larger of the two and not the sum: the
    // home indicator needs no more room than its inset.
    const BASE = 24
    const paddingStyle = {
        paddingTop: BASE + (parentAnchor !== 'bottom' ? insets.top : 0),
        paddingBottom: parentAnchor === 'top' ? BASE : Math.max(BASE, insets.bottom),
        paddingLeft: BASE + (parentAnchor === 'left' ? insets.left : 0),
        paddingRight: BASE + (parentAnchor === 'right' ? insets.right : 0),
    }

    if (presentation === 'inline') {
        // No ref here: gluestack types the content ref as its own props rather
        // than a view, which no plain view satisfies, and no caller sets one.
        return (
            <AnimatedView
                {...props}
                className={inlineDrawerContentStyle({ anchor: parentAnchor, class: className })}
                style={[{ padding: BASE }, style]}
            />
        )
    }

    const customClass =
        parentAnchor === 'left' || parentAnchor === 'right'
            ? `top-0 ${parentAnchor === 'left' ? 'left-0' : 'right-0'}`
            : `left-0 ${parentAnchor === 'top' ? 'top-0' : 'bottom-0'}`

    const enteringAnimation = enteringAnimationOf(parentAnchor)
    const exitingAnimation = exitingAnimationOf(parentAnchor)

    return (
        <GestureDetector gesture={gesture}>
            <UIDrawer.Content
                ref={mergedRef}
                // `useLayerFocus` of the Drawer does this. The scope of
                // gluestack takes the focus back from a Dialog above the drawer.
                focusScope={false}
                entering={enteringAnimation}
                exiting={exitingAnimation}
                {...props}
                // Composed, not replaced: this sits after {...props}, so
                // assigning it plainly would silently swallow a caller's own
                // onLayout.
                onLayout={e => {
                    const { width, height } = e.nativeEvent.layout
                    // Only a swipe reads it, and web has none. There, a render
                    // during the enter animation makes Reanimated keep the place
                    // of that moment, and a close then slides out from there:
                    // off the screen, where nobody sees it.
                    if (Platform.OS !== 'web') setPanelSize(isHorizontalAnchor ? width : height)
                    // Narrowed: RN's animated prop types widen onLayout to
                    // include a SharedValue, which is not callable.
                    if (typeof props.onLayout === 'function') props.onLayout(e)
                }}
                className={drawerContentStyle({
                    parentVariants: {
                        size: parentSize,
                        anchor: parentAnchor,
                    },
                    class: `${className || ''} ${customClass}`,
                })}
                style={[paddingStyle, style, animatedStyle]}
                pointerEvents="auto"
            >
                <LayerFocusHolder />
                {props.children}
            </UIDrawer.Content>
        </GestureDetector>
    )
})

const DrawerHeader = React.forwardRef<
    React.ComponentRef<typeof UIDrawer.Header>,
    IDrawerHeaderProps
>(function DrawerHeader({ className, ...props }, ref) {
    return (
        <UIDrawer.Header
            ref={ref}
            {...props}
            className={drawerHeaderStyle({
                class: className,
            })}
        />
    )
})

const DrawerBody = React.forwardRef<React.ComponentRef<typeof UIDrawer.Body>, IDrawerBodyProps>(
    function DrawerBody({ className, ...props }, ref) {
        const presentation = React.useContext(DrawerPresentationContext)
        return (
            <UIDrawer.Body
                ref={ref}
                {...props}
                className={drawerBodyStyle({
                    presentation,
                    class: className,
                })}
            />
        )
    }
)

const DrawerFooter = React.forwardRef<
    React.ComponentRef<typeof UIDrawer.Footer>,
    IDrawerFooterProps
>(function DrawerFooter({ className, ...props }, ref) {
    return (
        <UIDrawer.Footer
            ref={ref}
            {...props}
            className={drawerFooterStyle({
                class: className,
            })}
        />
    )
})

const DrawerCloseButton = React.forwardRef<
    React.ComponentRef<typeof UIDrawer.CloseButton>,
    IDrawerCloseButtonProps
>(function DrawerCloseButton({ className, accessibilityLabel = 'Close', ...props }, ref) {
    const onClose = useDrawerClose()
    // The button closes through the context: an inline Drawer mounts no
    // gluestack modal context, and an overlay's gluestack has no onClose on
    // web (see Drawer). Gluestack spreads these props over its own handler.
    const close = props.onPress ? {} : { onPress: onClose }
    return (
        <UIDrawer.CloseButton
            ref={ref}
            // The button shows only an icon, so without a label a screen
            // reader announces nothing.
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            {...props}
            {...close}
            className={drawerCloseButtonStyle({
                class: className,
            })}
        />
    )
})

Drawer.displayName = 'Drawer'
DrawerBackdrop.displayName = 'DrawerBackdrop'
DrawerContent.displayName = 'DrawerContent'
DrawerHeader.displayName = 'DrawerHeader'
DrawerBody.displayName = 'DrawerBody'
DrawerFooter.displayName = 'DrawerFooter'
DrawerCloseButton.displayName = 'DrawerCloseButton'

export {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerCloseButton,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
}
