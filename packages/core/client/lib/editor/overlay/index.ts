/**
 * The popovers of a native editor. Its page is a WebView, which cannot draw over the rest of the screen, so it sends a
 * message and the app draws the popover at the caret.
 */

export {
    AnchoredOverlayController,
    type AnchoredOverlayControllerProps,
    type AnchoredOverlayProps,
    type AnchoredOverlayRegistry,
} from '@tinycld/core/client/internal/lib/editor/overlay/AnchoredOverlayController'
export {
    type AnchoredOverlayAction,
    type AnchoredOverlayRect,
    type AnchoredOverlayRequest,
    type AnchoredOverlayResponseAction,
    type AnchoredOverlayState,
    anchoredOverlayReducer,
    decodeUiMessage,
    initialAnchoredOverlayState,
    resolvePopoverPosition,
} from '@tinycld/core/client/internal/lib/editor/overlay/anchored-overlay-state'
export {
    type EditorOverlayHandle,
    registerEditorOverlay,
    resetEditorOverlayRegistry,
    useEditorOverlay,
} from '@tinycld/core/client/internal/lib/editor/overlay/editor-overlay-registry'
export {
    publishUiMessage,
    resetUiMessageBus,
    subscribeUiMessage,
} from '@tinycld/core/client/internal/lib/editor/overlay/ui-message-bus'
