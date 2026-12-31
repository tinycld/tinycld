import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { useShowsField } from '@tinycld/core/client/internal/components/show-field'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import {
    BACKDROP_PROPS,
    backdropName,
    LayerScope,
    OverlayPortal,
    useLayerFocus,
    useOverlayLayer,
    wasConsumedByLayerDismissal,
} from '@tinycld/core/client/ui/overlay'
import { AbandonedScope, HIDDEN } from '@tinycld/core/client/ui/overlay/abandoned-scope'
import { AbandonedProvider, useOpenUnlessCovered } from '@tinycld/core/client/ui/overlay/covered'
import { useExitLimit } from '@tinycld/core/client/ui/overlay/exit-limit'
import { LayerFocusHolder } from '@tinycld/core/client/ui/overlay/focus-holder'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import {
    useBlurOnClose,
    useHoldNativeFocusOut,
} from '@tinycld/core/client/ui/overlay/hold-native-focus'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { useIsSheet } from '@tinycld/core/client/ui/overlay/use-is-sheet'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import {
    centeredLiftFor,
    keyboardCap,
    useKeyboardCover,
} from '@tinycld/core/client/ui/sheet/keyboard-cover'
import {
    SurfaceRoomProvider,
    surfaceRoom,
    useSurfaceRoom,
} from '@tinycld/core/client/ui/sheet/surface-room'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { X } from 'lucide-react-native'
import {
    createContext,
    type ReactNode,
    type Ref,
    type RefObject,
    useContext,
    useRef,
    useState,
} from 'react'
import {
    Platform,
    Pressable,
    ScrollView,
    type ScrollViewInstance,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
    type ViewInstance,
} from 'react-native'
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated'

/**
 * The centered surface: a title row with a close button, a body that scrolls
 * once the dialog is as tall as the screen allows, and a footer whose
 * buttons stay put. On the mobile breakpoint the same parts render as a
 * Sheet. See docs/overlays.md.
 *
 *     <Dialog isOpen={isOpen} onClose={close} title="Notebook settings" size="sm">
 *         <Dialog.Body>…fields…</Dialog.Body>
 *         <Dialog.Footer>
 *             <Dialog.CancelButton onPress={close} />
 *             <Dialog.ActionButton label="Save" onPress={save} isDisabled={!canSave} />
 *         </Dialog.Footer>
 *     </Dialog>
 *
 * Anything that must NOT scroll with the body — a segmented control, a
 * search field — goes between the two as an ordinary child.
 */
export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'full'
export type DialogPresentation = 'auto' | 'dialog' | 'sheet'
export type DialogPlacement = 'center' | 'top'

export interface DialogProps {
    isOpen: boolean
    /**
     * It can refuse, and then it must change nothing: a form that saves stays
     * open. After a navigation it can run more than one time.
     */
    onClose: () => void
    /**
     * Close when the path changes (the default). While `onClose` refuses, the
     * dialog is hidden. A dialog that its route owns passes false: it goes with
     * its route, and its `onClose` may navigate. In an overlay that the user
     * left, it is hidden and `onClose` does not run.
     */
    closesOnNavigate?: boolean
    /**
     * True while the dialog has text that is not saved. On native, the page of
     * the dialog stays mounted below the next page: the dialog then hides,
     * `onClose` does not run, and the text is there again on the way back. The
     * page itself asks before it goes away (`useLeaveGuard`, in the page and not
     * in the content of the dialog).
     */
    keepsDraft?: boolean
    title: string
    /** One line under the title, for a dialog whose purpose needs a sentence. */
    description?: string
    /**
     * Replaces the whole title row; `null` renders no header at all (a
     * lightbox whose content carries its own toolbar). The dialog still closes
     * on Escape and the backdrop.
     */
    header?: ReactNode
    /** sm 360 · md 420 · lg 480 · xl 640 · full (95% of the viewport, 90% tall). */
    size?: DialogSize
    /** `auto` is a sheet on the mobile breakpoint at the open, and stays so until the close. Pin `dialog` for a confirm that must stay centered. */
    presentation?: DialogPresentation
    /**
     * `top` is for a search: the field stays in its place while the list below
     * it changes, and clear of the keyboard of a phone. The dialog then has no
     * enter animation, because Reanimated hides it until the animation starts,
     * and the first key after a shortcut would not reach the field. A sheet
     * does not read it.
     */
    placement?: DialogPlacement
    /** On the content box, which is what an e2e test scopes to. */
    testID?: string
    /** Off for a dialog that must be answered — a confirm — rather than dismissed. */
    hasCloseButton?: boolean
    /** Focused on open instead of the first focusable element. That one gets the focus when this one cannot take it. */
    initialFocusRef?: RefObject<{ focus: () => void } | null>
    /**
     * Moves the focus on close, in place of handing it back to the element
     * that opened the dialog: for a dialog whose opener may be gone by then.
     * Called one frame after the dialog closes or unmounts, on web only when
     * the focus is then on the body, on a backdrop or still inside the dialog.
     * It also runs when the owner unmounts with the dialog open, so it must focus only
     * refs of its own screen. Full rules: `onRestoreFocus` of useLayerFocus,
     * ui/overlay/focus.ts.
     */
    onRestoreFocus?: () => void
    children: ReactNode
}

// Whether the surface is a sheet, for the footer's safe-area padding.
const DialogPresentationContext = createContext<'dialog' | 'sheet'>('dialog')

const WIDTH_CLASS: Record<DialogSize, string> = {
    sm: 'w-[90%] max-w-[360px]',
    md: 'w-[90%] max-w-[420px]',
    lg: 'w-[90%] max-w-[480px]',
    xl: 'w-[90%] max-w-[640px]',
    full: 'w-[95%] max-w-[1400px]',
}
// A `full` dialog pinned to the dialog presentation on a phone is the whole
// screen: a lightbox has no use for a windowed frame there.
const FULL_MOBILE_CLASS = 'w-full h-full rounded-none border-0'

function sizeClass(size: DialogSize, placement: DialogPlacement, isMobile: boolean): string {
    if (size === 'full') return isMobile ? FULL_MOBILE_CLASS : `${WIDTH_CLASS.full} h-[90%]`
    // At the top, the keyboard of a phone covers the lower half
    return `${WIDTH_CLASS[size]} ${placement === 'top' ? 'max-h-[55%]' : 'max-h-[90%]'}`
}

/**
 * What keeps clear of the notch and the system bars in a `full` dialog: the
 * content of a surface that is the whole screen, and else the surface, which
 * is so near the edges that a notch covers a part of it. The content of the
 * other sizes keeps clear by the free part around the surface and its padding.
 */
type SafeAreaPart = 'content' | 'surface' | null

function safeAreaPart(size: DialogSize, isMobile: boolean): SafeAreaPart {
    if (size !== 'full') return null
    return isMobile ? 'content' : 'surface'
}

/** The free part of the window above a dialog at the top. */
const TOP_SPACE = 0.06

/** The same parts of the height as `max-h-[90%]` and `max-h-[55%]` above, for the time that the keyboard shows. */
const MAX_HEIGHT = 0.9
const MAX_HEIGHT_AT_TOP = 0.55

const BACKDROP_EXIT_MS = 150

function DialogRoot({
    isOpen: isOpenProp,
    onClose,
    closesOnNavigate = true,
    keepsDraft = false,
    title,
    description,
    header,
    size = 'sm',
    presentation = 'auto',
    placement = 'center',
    testID,
    hasCloseButton = true,
    initialFocusRef,
    onRestoreFocus,
    children,
}: DialogProps) {
    // A dialog that covered content opens by itself would draw over the cover.
    const isOpen = useOpenUnlessCovered(isOpenProp)
    const { isAbandoned, watcher } = useCloseOnNavigate(
        isOpen,
        onClose,
        closesOnNavigate,
        keepsDraft
    )
    const isMobile = useBreakpoint() === 'mobile'
    const isSheet = useIsSheet(presentation, isOpen)

    if (isSheet) {
        return (
            <>
                {watcher}
                <AbandonedProvider value={isAbandoned}>
                    <Sheet
                        isOpen={isOpen}
                        onClose={onClose}
                        // The hook above asks for it
                        closesOnNavigate={false}
                        title={header ? undefined : title}
                        label={title}
                        description={description}
                        initialFocusRef={initialFocusRef}
                        onRestoreFocus={onRestoreFocus}
                        testID={testID}
                    >
                        {/* Inside the Sheet's content: on native the Sheet draws its
                            content in an overlay host, which a provider around the
                            Sheet does not reach. */}
                        <DialogPresentationContext.Provider value="sheet">
                            {header}
                            {children}
                        </DialogPresentationContext.Provider>
                    </Sheet>
                </AbandonedProvider>
            </>
        )
    }
    if (!isOpen) return null
    return (
        <>
            {watcher}
            <DialogLayer
                onClose={onClose}
                isAbandoned={isAbandoned}
                label={title}
                sizeClass={sizeClass(size, placement, isMobile)}
                inSafeArea={safeAreaPart(size, isMobile)}
                isAtTop={placement === 'top'}
                testID={testID}
                initialFocusRef={initialFocusRef}
                onRestoreFocus={onRestoreFocus}
                hasTitleClose={header === undefined && hasCloseButton}
                header={
                    header === undefined ? (
                        <DialogHeader
                            title={title}
                            description={description}
                            onClose={onClose}
                            hasCloseButton={hasCloseButton}
                        />
                    ) : (
                        header
                    )
                }
            >
                {children}
            </DialogLayer>
        </>
    )
}

/**
 * Keeps a centered dialog between the status bar and the soft keyboard: it rises and its body scrolls. On a phone on its
 * side, the keyboard covers the lower half, and the lower field and the buttons were below it. A dialog at the top keeps
 * its place. A `full` dialog takes the keyboard as a larger lower inset.
 */
function useDialogKeyboard(inSafeArea: SafeAreaPart, isAtTop: boolean) {
    const { top, bottom } = useDeviceInsets()
    const { height } = useWindowDimensions()
    const { hostRef, onHostLayout, overlap, cover } = useKeyboardCover(true)
    const lift = useAnimatedStyle(() => ({
        transform: [{ translateY: isAtTop ? 0 : -centeredLiftFor(overlap.value, top) }],
    }))
    // A browser moves its own page for a keyboard
    if (Platform.OS === 'web') return { ...NO_KEYBOARD, bottom }
    if (inSafeArea !== null) {
        const covered = Math.max(bottom, cover?.overlap ?? 0)
        const share = inSafeArea === 'content' ? 1 : MAX_HEIGHT
        const cap = cover && Math.max(0, cover.hostHeight - top - covered) * share
        return { hostRef, onHostLayout, cap, bottom: covered, surfaceStyle: undefined }
    }

    const cap =
        cover &&
        keyboardCap({
            side: 'bottom',
            hostHeight: cover.hostHeight,
            overlap: cover.overlap,
            paddingBottom: 0,
            topReserve: isAtTop ? top + height * TOP_SPACE : top,
            maxHeightPercent: isAtTop ? MAX_HEIGHT_AT_TOP : MAX_HEIGHT,
        })
    const maxHeight = cap === null ? null : { maxHeight: cap }
    return { hostRef, onHostLayout, cap, bottom, surfaceStyle: [maxHeight, lift] }
}

const NO_KEYBOARD = {
    hostRef: undefined,
    onHostLayout: undefined,
    cap: null,
    surfaceStyle: undefined,
}

function DialogLayer({
    onClose,
    isAbandoned,
    label,
    sizeClass,
    inSafeArea,
    isAtTop,
    testID,
    initialFocusRef,
    onRestoreFocus,
    header,
    hasTitleClose,
    children,
}: {
    onClose: () => void
    isAbandoned: boolean
    /** The dialog's accessible name: its title, also when a custom header replaces the title row. */
    label: string
    sizeClass: string
    inSafeArea: SafeAreaPart
    isAtTop: boolean
    testID?: string
    initialFocusRef?: DialogProps['initialFocusRef']
    onRestoreFocus?: DialogProps['onRestoreFocus']
    header: ReactNode
    /** The header is the title row of the kit with its Close button. A tiny room has no title row. */
    hasTitleClose: boolean
    children: ReactNode
}) {
    const backdropColor = useThemeColor('overlay-backdrop')
    const { top, right, left } = useDeviceInsets()
    const keyboard = useDialogKeyboard(inSafeArea, isAtTop)
    const room = surfaceRoom(keyboard.cap)
    const safeArea = {
        paddingTop: top,
        paddingRight: right,
        paddingBottom: keyboard.bottom,
        paddingLeft: left,
    }
    const { height } = useWindowDimensions()
    const entering = isAtTop ? undefined : FadeIn.duration(150)
    const limitBackdropExit = useExitLimit(BACKDROP_EXIT_MS)
    const place = isAtTop
        ? { className: 'justify-start', style: { paddingTop: top + height * TOP_SPACE } }
        : { className: 'justify-center', style: null }
    // State from a callback ref: the surface mounts inside the host a commit
    // after this component does, and the focus effect must run then.
    const [surfaceNode, setSurfaceNode] = useState<ViewInstance | null>(null)

    // The backdrop covers the host, so an outside press is a backdrop press;
    // the layer joins the stack for the Android back button and for Escape.
    const { isTopLayer } = useOverlayLayer({
        isOpen: !isAbandoned,
        nodes: () => [surfaceNode as unknown as Node | null],
        onDismiss: onClose,
        dismissOnOutside: false,
        isModal: true,
    })
    useLayerFocus({
        isActive: !isAbandoned,
        container: surfaceNode as unknown as HTMLElement | null,
        initialFocusRef,
        onRestoreFocus,
    })
    useBlurOnClose(!isAbandoned, surfaceNode)
    useHoldNativeFocusOut(isAbandoned, surfaceNode)
    const frontLayer = useFrontLayer(!isAbandoned, 'root')

    return (
        <OverlayPortal>
            <LayerScope onEscape={onClose} isActive={!isAbandoned} isHidden={isAbandoned}>
                <View
                    ref={keyboard.hostRef}
                    onLayout={keyboard.onHostLayout}
                    style={[
                        StyleSheet.absoluteFill,
                        inSafeArea === 'surface' && safeArea,
                        place.style,
                        isAbandoned && HIDDEN,
                    ]}
                    className={`items-center ${place.className}`}
                    {...frontLayer}
                >
                    <Animated.View
                        ref={limitBackdropExit}
                        entering={entering}
                        exiting={FadeOut.duration(BACKDROP_EXIT_MS)}
                        style={StyleSheet.absoluteFill}
                    >
                        {/* Not in the accessibility tree while the header is there: its Close
                            button is the one "Close" a reader (or a test) should find.

                            The backdrop closes the dialog only for a press that is
                            really aimed at it. A menu or popover opened from inside the
                            dialog draws over this same backdrop, so one press outside
                            the menu produces both a pointerdown that dismisses the menu
                            and then a click here, by which time the dialog is back on
                            top. Acting on that click would dismiss two layers with one
                            press and throw away everything the user had entered. Both
                            guards are needed: `isTopLayer` for a press while the menu is
                            still open, and `wasConsumedByLayerDismissal` for the click
                            that follows the press which closed it. A genuine second
                            press still closes the dialog. */}
                        <Pressable
                            {...BACKDROP_PROPS}
                            style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor }]}
                            onPress={event => {
                                if (!isTopLayer()) return
                                const native = event?.nativeEvent as
                                    | { pointerId?: number }
                                    | undefined
                                if (wasConsumedByLayerDismissal(native)) return
                                onClose()
                            }}
                            {...backdropName(!hasTitleClose || room !== 'tiny')}
                        />
                    </Animated.View>
                    {/* A PREDEFINED entering animation, on purpose: a custom keyframe
                        (`ZoomIn.withInitialValues`) makes Reanimated pin the box's
                        width and height on web once it has run, after which the
                        dialog can never grow with its content. */}
                    <Animated.View
                        ref={setSurfaceNode}
                        entering={entering}
                        testID={testID}
                        role="dialog"
                        aria-modal
                        aria-label={label}
                        accessibilityViewIsModal
                        tabIndex={-1}
                        pointerEvents="auto"
                        // The first is for a `full` dialog only, the second for each other size
                        style={[inSafeArea === 'content' && safeArea, keyboard.surfaceStyle]}
                        className={`bg-background rounded-md overflow-hidden border border-border/80 shadow-hard-2 ${sizeClass}`}
                    >
                        <AbandonedScope isAbandoned={isAbandoned}>
                            <SurfaceRoomProvider value={room}>
                                <LayerFocusHolder />
                                {header}
                                {children}
                            </SurfaceRoomProvider>
                        </AbandonedScope>
                    </Animated.View>
                </View>
            </LayerScope>
        </OverlayPortal>
    )
}

function DialogHeader({
    title,
    description,
    onClose,
    hasCloseButton,
}: {
    title: string
    description?: string
    onClose: () => void
    hasCloseButton: boolean
}) {
    const room = useSurfaceRoom()
    if (room === 'tiny') return null
    const isSmall = room === 'small'
    return (
        <View className={`flex-row items-start gap-3 px-5 ${isSmall ? 'pt-2 pb-1' : 'pt-5 pb-3'}`}>
            <View className="flex-1 gap-1">
                <Text className="text-[16px] font-semibold text-foreground">{title}</Text>
                <DialogDescription text={isSmall ? undefined : description} />
            </View>
            <DialogCloseButton isVisible={hasCloseButton} onPress={onClose} />
        </View>
    )
}

function DialogDescription({ text }: { text?: string }) {
    if (!text) return null
    return <Text className="text-[13px] text-muted-foreground">{text}</Text>
}

function DialogCloseButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const mutedColor = useThemeColor('muted')
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onPress}
            hitSlop={8}
            className="rounded-md p-0.5 -mr-1 -mt-0.5 hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <X size={16} color={mutedColor} strokeWidth={2.2} />
        </Pressable>
    )
}

interface DialogBodyProps {
    children: ReactNode
    /** Replaces the default horizontal padding + row gap on the scrolled content. */
    contentClassName?: string
    testID?: string
}

/**
 * The part that scrolls. `shrink` with no `grow` is the whole trick: the body
 * is exactly as tall as its content until the dialog's cap bites, and only
 * then does it give way and scroll — the header and footer never move. A
 * `full` dialog is the exception: its body fills the fixed height.
 */
function DialogBody({ children, contentClassName, testID }: DialogBodyProps) {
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
        >
            {children}
        </ScrollView>
    )
}

/** The button row. Pinned below the body, so it stays reachable however long the body gets. */
function DialogFooter({ children, className }: { children: ReactNode; className?: string }) {
    const presentation = useContext(DialogPresentationContext)
    const paddingY = useSurfaceRoom() === 'full' ? 'py-3' : 'py-1'
    if (presentation === 'sheet')
        return <Sheet.Footer className={className}>{children}</Sheet.Footer>
    return (
        <View
            className={`flex-row justify-end items-center gap-2 px-5 ${paddingY} border-t border-border ${className ?? ''}`}
        >
            {children}
        </View>
    )
}

interface DialogCancelButtonProps {
    onPress: () => void
    label?: string
    isDisabled?: boolean
    testID?: string
}

/** The quiet dismiss beside the action — text only, so the primary button reads as the answer. */
function DialogCancelButton({
    onPress,
    label = 'Cancel',
    isDisabled = false,
    testID,
}: DialogCancelButtonProps) {
    const className = useTouchTarget()
    return (
        <Button
            onPress={onPress}
            isDisabled={isDisabled}
            size="sm"
            variant="ghost"
            className={className}
            testID={testID}
        >
            <ButtonText>{label}</ButtonText>
        </Button>
    )
}

/**
 * ⌘/Ctrl+Enter for a dialog's primary action, typed in its fields too. Opt-in
 * per dialog (ConfirmDialog, PromptDialog): a dialog whose body holds an
 * editor may already bind ⌘↵ there.
 */
export const DIALOG_SUBMIT_SHORTCUT: ButtonShortcut = {
    keys: '$mod+Enter',
    scope: 'modal',
    allowInInputs: true,
}

interface DialogActionButtonProps {
    label: string
    onPress: () => void
    isDisabled?: boolean
    isDestructive?: boolean
    /**
     * The action sends a change to the server (the default: a dialog's
     * primary action is almost always a save), so it is a ServerActionButton,
     * with the reason beside it while a change cannot reach the server. Pass
     * false for an action that stays on the device (Done, Print, Open).
     */
    requiresServer?: boolean
    /** Pass false when an action before this one in the footer shows the reason, so that it shows one time. */
    showsReason?: boolean
    /** A keyboard shortcut for the action; the button then shows it (see ShortcutButton). */
    shortcut?: ButtonShortcut
    /** For a caller that gives it the focus again: a button that is off loses it. */
    buttonRef?: Ref<ViewInstance>
    testID?: string
}

function DialogActionButton({
    requiresServer = true,
    showsReason = true,
    ...props
}: DialogActionButtonProps) {
    const writes = useWritesAvailable()
    return (
        <>
            <WritesUnavailableHint
                isVisible={showsReason && requiresServer && !writes.available}
                reason={writes.reason}
            />
            <ActionButtonControl requiresServer={requiresServer} {...props} />
        </>
    )
}

function ActionButtonControl({
    label,
    onPress,
    isDisabled = false,
    isDestructive = false,
    requiresServer,
    shortcut,
    buttonRef,
    testID,
}: Omit<DialogActionButtonProps, 'showsReason'> & { requiresServer: boolean }) {
    const variant = isDestructive ? 'destructive' : 'default'
    const className = useTouchTarget()
    if (shortcut) {
        return (
            <ShortcutButton
                ref={buttonRef}
                label={label}
                shortcut={shortcut}
                onPress={onPress}
                isDisabled={isDisabled}
                serverAction={requiresServer}
                size="sm"
                variant={variant}
                className={className}
                testID={testID}
            />
        )
    }
    const ActionButton = requiresServer ? ServerActionButton : Button
    return (
        <ActionButton
            // The type of the library says that the ref gets the props, and it gets the view
            ref={buttonRef as unknown as Ref<never>}
            onPress={onPress}
            isDisabled={isDisabled}
            size="sm"
            variant={variant}
            className={className}
            testID={testID}
        >
            <ButtonText>{label}</ButtonText>
        </ActionButton>
    )
}

function WritesUnavailableHint({ isVisible, reason }: { isVisible: boolean; reason: string }) {
    if (!isVisible) return null
    return <Text className="flex-1 text-xs text-muted-foreground">{reason}</Text>
}

const Dialog = Object.assign(DialogRoot, {
    Body: DialogBody,
    Footer: DialogFooter,
    CancelButton: DialogCancelButton,
    ActionButton: DialogActionButton,
})

export { Dialog }
