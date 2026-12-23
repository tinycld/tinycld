/**
 * The popovers of a native editor. Its page is a WebView, which cannot draw over the rest of the screen, so it sends a
 * message and the app draws the popover at the caret.
 */

export {
    AnchoredOverlayController,
    type AnchoredOverlayProps,
    type AnchoredOverlayRegistry,
} from '@tinycld/core/client/internal/lib/editor/overlay/AnchoredOverlayController'
export { useEditorOverlay } from '@tinycld/core/client/internal/lib/editor/overlay/editor-overlay-registry'
