import { railWidth } from '@tinycld/core/client/components/workspace/rail-width'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import {
    TOAST_ACTION_COLOR,
    TOAST_ICON_COLORS,
} from '@tinycld/core/client/internal/components/toast-colors'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { loadNotifyEvents } from '@tinycld/core/client/internal/lib/notify/events-store'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { type Toast as ToastType, useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { OverlayPortal } from '@tinycld/core/client/ui/overlay'
import { useIsPageCovered } from '@tinycld/core/client/ui/overlay/front-layer'
import { useSurfaceShadow } from '@tinycld/core/client/ui/overlay/surface-shadow'
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { AlertTriangle, CheckCircle, Info, X, XCircle } from 'lucide-react-native'
import { useEffect, useRef } from 'react'
import {
    AccessibilityInfo,
    Animated,
    Platform,
    Pressable,
    Text,
    View,
    type ViewStyle,
} from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'

type ToastEdge = 'top' | 'bottom'

// Where the stack is pinned. The container is `box-none`, but each card is an
// opaque surface (it carries a dismiss button), so for a card's lifetime —
// 4–8s — nothing underneath it is clickable. That makes placement the whole
// question: it must be a region no package puts time-critical controls in.
//
// Desktop/tablet web goes bottom-left, clear of the rail. Top-right is where
// every package's header action cluster lives, so a toast raised by an action
// would land exactly on the controls a user reaches for next. Bottom-right is
// for a compose window. Bottom-left past the rail covers only the tail of a
// sidebar list.
// Native and mobile-web keep the banner-style top placement: a bottom stack
// there would sit on the mobile tab bar.
function useToastPlacement(): { edge: ToastEdge; style: ViewStyle } {
    const insets = useDeviceInsets()
    const breakpoint = useBreakpoint()

    if (Platform.OS !== 'web') {
        // Toasts sit in a host at the app root, above every layout that insets its own
        // content, so they must clear the sensor housing themselves — 8pt is
        // well inside a landscape inset. Same max()-not-add rule as
        // useSafeAreaPadding (these are `left`/`right` offsets rather than
        // padding, so they cannot use the hook directly).
        return {
            edge: 'top',
            style: { top: 60, right: Math.max(8, insets.right), left: Math.max(8, insets.left) },
        }
    }
    if (breakpoint === 'mobile') {
        return { edge: 'top', style: { top: 16, right: 16, width: 360 } }
    }
    return { edge: 'bottom', style: { bottom: 16, left: railWidth(insets.left) + 16, width: 360 } }
}

const ERROR_NOTICE_MS = 8000

// The browser has no such driver, and React Native writes a warning for the request
const HAS_NATIVE_DRIVER = Platform.OS !== 'web'

function showNotice({ title, body, action }: ErrorNotice) {
    const { addToast } = useToastStore.getState()
    addToast({ title, body, action, variant: 'error', duration: ERROR_NOTICE_MS })
}

/** The messages of the app, and each failure that no form shows. The root layout has the one instance. */
export function ToastRenderer() {
    const toasts = useToastStore(s => s.toasts)
    useEffect(() => onErrorNotice(showNotice), [])
    useEffect(() => {
        // Before the first event, which can be that there is no network
        void loadNotifyEvents()
    }, [])
    const placement = useToastPlacement()
    const inertExemptRef = useInertExempt()
    const cards = toasts.map(toast => (
        <ToastCard key={toast.id} toast={toast} edge={placement.edge} />
    ))

    return (
        // Also with no toast: a screen reader says what comes into a live region that it already knows, and it can miss
        // a region that comes with its text in it.
        <OverlayPortal host="notices">
            <View
                // A modal layer's `inert` would otherwise swallow it — leaving
                // Dismiss and Undo dead and the toast invisible to a screen
                // reader at the moment it has something to say. A toast raised by
                // a dialog's own save is exactly that case.
                ref={inertExemptRef}
                testID="toast-stack"
                accessibilityLiveRegion="polite"
                style={{ position: 'absolute', gap: 8, ...placement.style }}
                pointerEvents="box-none"
            >
                {cards}
            </View>
        </OverlayPortal>
    )
}

const VARIANT_ICONS = {
    info: Info,
    success: CheckCircle,
    warning: AlertTriangle,
    error: XCircle,
} as const

/** For a view around each text and the icon: on Android a `Text` has no `pointerEvents`, and it takes the press. */
const NO_PRESS = { pointerEvents: 'none' } as const

function entranceOffset(edge: ToastEdge, isReducedMotion: boolean) {
    if (isReducedMotion) return 0
    return edge === 'top' ? -20 : 20
}

/** iOS has no live regions, so the app gives the text of a new toast to VoiceOver itself. */
function useIosAnnouncement({ title, body }: ToastType) {
    useEffect(() => {
        if (Platform.OS !== 'ios') return
        AccessibilityInfo.announceForAccessibility(body ? `${title}. ${body}` : title)
    }, [title, body])
}

function ToastCard({ toast, edge }: { toast: ToastType; edge: ToastEdge }) {
    useIosAnnouncement(toast)
    const isPageCovered = useIsPageCovered()
    const isError = toast.variant === 'error'
    const removeToast = useToastStore(s => s.removeToast)
    const bgColor = useThemeColor('surface-secondary')
    const borderColor = useThemeColor('border')
    const mutedColor = useThemeColor('muted-foreground')
    const iconColor = useThemeColor(TOAST_ICON_COLORS[toast.variant])
    const actionColor = useThemeColor(TOAST_ACTION_COLOR)
    const shadow = useSurfaceShadow(6)

    // RN Animated ignores the OS reduced-motion setting, so the card reads it
    // (via reanimated, as the overlays do): reduced, it is drawn at rest and
    // leaves at once.
    const isReducedMotion = useReducedMotion()
    const opacity = useRef(new Animated.Value(isReducedMotion ? 1 : 0)).current
    // Slide in from the edge the stack is pinned to.
    const translateY = useRef(new Animated.Value(entranceOffset(edge, isReducedMotion))).current

    useEffect(() => {
        if (isReducedMotion) {
            const timer = setTimeout(() => removeToast(toast.id), toast.duration)
            return () => clearTimeout(timer)
        }

        Animated.parallel([
            Animated.timing(opacity, {
                toValue: 1,
                duration: 200,
                useNativeDriver: HAS_NATIVE_DRIVER,
            }),
            Animated.timing(translateY, {
                toValue: 0,
                duration: 200,
                useNativeDriver: HAS_NATIVE_DRIVER,
            }),
        ]).start()

        const timer = setTimeout(() => {
            Animated.timing(opacity, {
                toValue: 0,
                duration: 150,
                useNativeDriver: HAS_NATIVE_DRIVER,
            }).start(() => removeToast(toast.id))
        }, toast.duration)

        return () => clearTimeout(timer)
    }, [opacity, translateY, toast.id, toast.duration, removeToast, isReducedMotion])

    const Icon = VARIANT_ICONS[toast.variant]

    return (
        // `box-none` on the card as well as on the renderer's container: the
        // container's box-none only made the CONTAINER transparent, and the
        // opaque card underneath it still swallowed every click in its 360px
        // strip — over the right-hand controls of any screen's header — for
        // its whole 4s life. Only the dismiss X and the action are targets;
        // a press anywhere else falls through to what the card is covering.
        // Above a layer, that is its backdrop, and the press would close the
        // layer: there the card takes it.
        <Animated.View
            testID="toast-card"
            pointerEvents={isPageCovered ? 'auto' : 'box-none'}
            // The stack is a polite region, and an error does not wait
            accessibilityLiveRegion={isError ? 'assertive' : undefined}
            role={isError ? 'alert' : undefined}
            style={{
                opacity,
                transform: [{ translateY }],
                backgroundColor: bgColor,
                borderColor,
                borderWidth: 1,
                borderRadius: 12,
                padding: 14,
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                ...shadow,
            }}
        >
            <View style={NO_PRESS}>
                <Icon size={18} color={iconColor} style={{ marginTop: 1 }} />
            </View>

            {/* The variant otherwise shows only as a colour; the testID lets e2e assert it. */}
            <View
                style={{ flex: 1, gap: 2 }}
                pointerEvents="box-none"
                testID={`toast-variant-${toast.variant}`}
            >
                <View style={NO_PRESS}>
                    <Text className="text-sm font-semibold text-foreground">{toast.title}</Text>
                </View>
                <ToastBody isVisible={!!toast.body} body={toast.body} color={mutedColor} />
                <ToastAction action={toast.action} color={actionColor} />
            </View>

            <DismissButton color={mutedColor} onPress={() => removeToast(toast.id)} />
        </Animated.View>
    )
}

// The target of a finger takes the padding of the card and the gap beside the text, so the card keeps its size
const IN_PADDING = '-my-3.5 -mr-3.5 -ml-2.5 items-center justify-center'

function DismissButton({ color, onPress }: { color: string; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    return (
        <Pressable
            onPress={onPress}
            className={touchTarget && `${touchTarget} ${IN_PADDING}`}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
        >
            <X size={16} color={color} />
        </Pressable>
    )
}

function ToastBody({
    isVisible,
    body,
    color,
}: {
    isVisible: boolean
    body?: string
    color: string
}) {
    if (!isVisible) return null
    return (
        <View style={NO_PRESS}>
            <Text style={{ fontSize: 13, color }}>{body}</Text>
        </View>
    )
}

// The target of a finger takes the padding of the card, and some of the text above it, which is no target
const BELOW_TEXT = '-mt-2.5 -mb-3.5 justify-center'

function ToastAction({
    action,
    color,
}: {
    action?: { label: string; onPress: () => void }
    color: string
}) {
    const touchTarget = useTouchTarget()
    if (!action) return null
    return (
        <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            className={touchTarget ? `${touchTarget} ${BELOW_TEXT}` : 'mt-1'}
        >
            <Text style={{ fontSize: 13, fontWeight: '600', color }}>{action.label}</Text>
        </Pressable>
    )
}
