import { UI_POPOVER_RESULT } from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useEffect, useReducer, useRef, useState } from 'react'
import {
    Dimensions,
    Keyboard,
    Platform,
    ScrollView,
    StyleSheet,
    useWindowDimensions,
    View,
    type ViewInstance,
} from 'react-native'
import { FullWindowOverlay } from 'react-native-screens'
import {
    type AnchoredOverlayResponseAction,
    anchoredOverlayReducer,
    decodeUiMessage,
    initialAnchoredOverlayState,
    keyboardCover,
    type PopoverPosition,
    resolvePopoverPosition,
} from './anchored-overlay-state'
import { subscribeUiMessage } from './ui-message-bus'

// The same distance as on the web
const POPOVER_GAP_PX = 4
// It limits the height, and it decides if the popover opens above the caret. A measured height would come one frame
// later, and the popover would jump.
const POPOVER_HEIGHT_ESTIMATE_PX = 320
const POPOVER_WIDTH_PX = 260
// A view that is not laid out never answers a request for its place
const MEASURE_LIMIT_MS = 250

/** What this module uses of the two refs of a native editor. Each part is tested before its use. */
interface WebViewMeasurable {
    measure(
        cb: (
            x: number,
            y: number,
            width: number,
            height: number,
            pageX: number,
            pageY: number
        ) => void
    ): void
    measureInWindow(cb: (x: number, y: number, width: number, height: number) => void): void
    postMessage(message: string): void
}

type WebViewRef = React.RefObject<unknown> | null

type Box = Record<'pageX' | 'pageY' | 'width' | 'height', number>

export interface AnchoredOverlayProps {
    /** The contents that the page of the editor sent for this kind. */
    payload: unknown
    /** Sends the choice to the page, and closes the popover. */
    respond: (action: AnchoredOverlayResponseAction, payload?: unknown) => void
}

export interface AnchoredOverlayRegistry {
    [kind: string]: (props: AnchoredOverlayProps) => React.ReactNode
}

export interface AnchoredOverlayControllerProps {
    webViewRef: WebViewRef
    /** The view around the editor. The ref of the WebView itself cannot measure, and no popover shows without this. */
    measureRef?: WebViewRef
    registry: AnchoredOverlayRegistry
    /** The editor whose popovers this one shows. Without it, it shows those of each editor on the screen. */
    editorInstanceId?: string
}

/**
 * The place of the editor on the screen, or null. `measureInWindow` has the coordinates of the window, which the popover
 * needs. `measure` has those of the parent, but it also answers for a view that is in no window yet.
 */
async function measureWebView(ref: WebViewRef): Promise<Box | null> {
    const inWindow = await runMeasure(ref, 'measureInWindow')
    if (inWindow && inWindow.width > 0) return inWindow
    return runMeasure(ref, 'measure')
}

function runMeasure(ref: WebViewRef, method: 'measure' | 'measureInWindow'): Promise<Box | null> {
    const view = ref?.current as Partial<WebViewMeasurable> | null | undefined
    return new Promise(resolve => {
        const limit = setTimeout(() => resolve(null), MEASURE_LIMIT_MS)
        const settle = (box: Box | null) => {
            clearTimeout(limit)
            resolve(box)
        }
        try {
            if (method === 'measureInWindow' && view?.measureInWindow) {
                view.measureInWindow((pageX, pageY, width, height) =>
                    settle({ pageX, pageY, width, height })
                )
            } else if (method === 'measure' && view?.measure) {
                view.measure((_x, _y, width, height, pageX, pageY) =>
                    settle({ pageX, pageY, width, height })
                )
            } else settle(null)
        } catch {
            settle(null)
        }
    })
}

function postResult(
    ref: WebViewRef,
    result: { action: AnchoredOverlayResponseAction; payload?: unknown },
    requestId: string
) {
    const view = ref?.current as Partial<WebViewMeasurable> | null | undefined
    try {
        view?.postMessage?.(JSON.stringify(makeMessage('ui', UI_POPOVER_RESULT, result, requestId)))
    } catch {
        // The page is not there yet, or not any more. Then it has no popover to close.
    }
}

/**
 * Draws the popovers of a native editor, such as a list of names after `@`. The editor is a WebView, so its page cannot
 * draw over the rest of the screen: it sends a message, and this one draws. On the web it draws nothing.
 */
export function AnchoredOverlayController({
    webViewRef,
    measureRef,
    registry,
    editorInstanceId,
}: AnchoredOverlayControllerProps): React.ReactElement | null {
    const [{ open }, dispatch] = useReducer(anchoredOverlayReducer, initialAnchoredOverlayState)
    const [place, setPlace] = useState<{ requestId: string; at: PopoverPosition } | null>(null)
    const { top: topInset } = useDeviceInsets()

    useEffect(
        () =>
            subscribeUiMessage(message => {
                const action = decodeUiMessage(message)
                if (action) dispatch(action)
            }, editorInstanceId),
        [editorInstanceId]
    )

    // Both stay the same while the contents of a popover change, so the editor is measured one time for each popover
    const requestId = open?.requestId
    const rect = open?.rect
    const measured = measureRef ?? webViewRef
    useEffect(() => {
        if (requestId === undefined || rect === undefined) return
        let isCancelled = false
        measureWebView(measured).then(box => {
            if (isCancelled) return
            if (box === null) {
                // A popover in the corner of the screen is worse than none. The page must know that none is open.
                postResult(webViewRef, { action: 'dismiss' }, requestId)
                dispatch({ type: 'dismiss-external' })
                return
            }
            const { width: viewportWidth, height: viewportHeight } = Dimensions.get('window')
            const at = resolvePopoverPosition({
                rect,
                webViewOriginX: box.pageX,
                webViewOriginY: box.pageY,
                viewportWidth,
                viewportHeight,
                popoverWidth: POPOVER_WIDTH_PX,
                popoverHeightEstimate: POPOVER_HEIGHT_ESTIMATE_PX,
                gap: POPOVER_GAP_PX,
                keyboardCover: keyboardCover(viewportHeight, Keyboard.metrics()),
                topInset,
            })
            setPlace({ requestId, at })
        })
        return () => {
            isCancelled = true
        }
    }, [requestId, rect, measured, webViewRef, topInset])

    if (Platform.OS === 'web' || !open || place?.requestId !== open.requestId) return null
    const Body = registry[open.kind]
    if (!Body) return null

    const respond = (action: AnchoredOverlayResponseAction, payload?: unknown) => {
        postResult(webViewRef, { action, payload }, open.requestId)
        dispatch({ type: 'respond', requestId: open.requestId })
    }

    // Nothing catches a press beside the popover: the press moves the caret in the editor, and the page then closes the
    // popover. A catcher would take that press, and the user would press two times.
    return (
        <ScreenOverlayLayer>
            <View style={{ position: 'absolute', ...place.at, width: POPOVER_WIDTH_PX }}>
                {/* A press on a row must not only close the keyboard */}
                <ScrollView
                    testID="editor-popover"
                    style={{ maxHeight: place.at.maxHeight }}
                    keyboardShouldPersistTaps="always"
                >
                    <Body payload={open.payload} respond={respond} />
                </ScrollView>
            </View>
        </ScreenOverlayLayer>
    )
}

/**
 * A layer over the whole screen, which lets each press through. It is not a `Modal`: a modal takes the focus from the
 * editor and closes the keyboard, and the user must be able to type on to make the list shorter. Android has no such
 * layer, so there the parents must not clip it.
 */
function ScreenOverlayLayer({ children }: { children: React.ReactNode }) {
    if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>
    return <ParentLayer>{children}</ParentLayer>
}

/**
 * A layer over the parent, in which a place has the coordinates of the window. The parent can start below a header, and
 * it can end above a tab bar.
 */
function ParentLayer({ children }: { children: React.ReactNode }) {
    const layer = useRef<ViewInstance | null>(null)
    const [origin, setOrigin] = useState<{ left: number; top: number } | null>(null)
    const { width, height } = useWindowDimensions()
    const measure = () =>
        layer.current?.measureInWindow((x, y) => setOrigin({ left: 0 - x, top: 0 - y }))
    const contents = origin ? (
        <View style={{ position: 'absolute', ...origin, width, height }} pointerEvents="box-none">
            {children}
        </View>
    ) : null
    return (
        <View
            ref={layer}
            onLayout={measure}
            style={StyleSheet.absoluteFill}
            pointerEvents="box-none"
        >
            {contents}
        </View>
    )
}
