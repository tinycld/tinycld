import {
    UI_POPOVER_DISMISS_ON_SCROLL,
    UI_POPOVER_EXITED,
    UI_POPOVER_UPDATE,
    UI_SHOW_POPOVER,
} from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import type { EditorMessage } from '@tinycld/core/client/lib/editor/message-bus/types'

/** The place of the caret in the page of the editor, and how far the page was scrolled then. */
export interface AnchoredOverlayRect {
    top: number
    left: number
    width: number
    height: number
    scrollX: number
    scrollY: number
}

export interface AnchoredOverlayRequest {
    /** Which entry of the registry draws the popover. */
    kind: string
    requestId: string
    rect: AnchoredOverlayRect
    /** Only the entry of `kind` knows what is in it. */
    payload: unknown
}

export interface AnchoredOverlayState {
    open: AnchoredOverlayRequest | null
}

/** The answer to the page: put the choice in the text, or stop. */
export type AnchoredOverlayResponseAction = 'select' | 'dismiss'

export type AnchoredOverlayAction =
    | { type: 'show'; request: AnchoredOverlayRequest }
    | { type: 'update'; requestId: string; payload: unknown }
    | { type: 'respond'; requestId: string }
    | { type: 'dismiss-on-scroll' }
    | { type: 'dismiss-external' }
    | { type: 'webview-exited'; requestId: string }

export const initialAnchoredOverlayState: AnchoredOverlayState = { open: null }

/** One popover at a time. An action for a popover that is not open any more changes nothing. */
export function anchoredOverlayReducer(
    state: AnchoredOverlayState,
    action: AnchoredOverlayAction
): AnchoredOverlayState {
    if (action.type === 'show') return { open: action.request }
    if (state.open === null) return state
    if ('requestId' in action && action.requestId !== state.open.requestId) return state
    if (action.type === 'update') return { open: { ...state.open, payload: action.payload } }
    return initialAnchoredOverlayState
}

/** The action of a message of the page, or null for each other message and for one with a missing part. */
export function decodeUiMessage(message: EditorMessage): AnchoredOverlayAction | null {
    if (message.namespace !== 'ui') return null
    if (message.type === UI_POPOVER_DISMISS_ON_SCROLL) return { type: 'dismiss-on-scroll' }

    // Without it the page would never get an answer
    const { requestId } = message
    if (!requestId) return null
    if (message.type === UI_POPOVER_EXITED) return { type: 'webview-exited', requestId }

    const body = (message.payload ?? {}) as { kind?: unknown; rect?: unknown; payload?: unknown }
    const payload = body.payload ?? null
    if (message.type === UI_POPOVER_UPDATE) return { type: 'update', requestId, payload }
    if (message.type !== UI_SHOW_POPOVER) return null

    const { kind, rect } = body
    if (typeof kind !== 'string' || !isRect(rect)) return null
    return { type: 'show', request: { kind, requestId, rect, payload } }
}

const RECT_FIELDS = ['top', 'left', 'width', 'height', 'scrollX', 'scrollY'] as const

function isRect(value: unknown): value is AnchoredOverlayRect {
    if (value === null || typeof value !== 'object') return false
    const rect = value as Record<string, unknown>
    return RECT_FIELDS.every(field => typeof rect[field] === 'number')
}

export interface ResolvePositionInput {
    rect: AnchoredOverlayRect
    webViewOriginX: number
    webViewOriginY: number
    viewportWidth: number
    viewportHeight: number
    popoverWidth: number
    popoverHeightEstimate: number
    gap: number
    /** The height at the bottom of the screen that the keyboard covers: see `keyboardCover`. */
    keyboardCover?: number
    /** The height at the top of the screen that the status bar or the camera covers. */
    topInset?: number
}

/**
 * How much of a window of `windowHeight` the keyboard covers, from `Keyboard.metrics()`. On iOS the window keeps its
 * height below the keyboard. On Android it can be smaller already, and then the answer is 0.
 */
export function keyboardCover(
    windowHeight: number,
    keyboard: { screenY: number } | null | undefined
) {
    if (!keyboard || keyboard.screenY <= 0) return 0
    return Math.max(0, windowHeight - keyboard.screenY)
}

/** On the screen. It has `top` or `bottom`, never both: the edge that is next to the caret. */
export interface PopoverPosition {
    top?: number
    bottom?: number
    left: number
    /** A higher popover scrolls inside, so that none of it is off the screen or behind the keyboard. */
    maxHeight: number
}

const SCREEN_MARGIN_PX = 8

/**
 * Below the caret when the estimated height fits there, and else on the side with the most room. Above the caret the
 * bottom edge is fixed, so that a popover that is smaller than the estimate is still next to the caret.
 */
export function resolvePopoverPosition({
    rect,
    webViewOriginX,
    webViewOriginY,
    viewportWidth,
    viewportHeight,
    popoverWidth,
    popoverHeightEstimate,
    gap,
    keyboardCover = 0,
    topInset = 0,
}: ResolvePositionInput): PopoverPosition {
    const caretTop = webViewOriginY + rect.top
    const caretBottom = caretTop + rect.height
    const lastLeft = Math.max(SCREEN_MARGIN_PX, viewportWidth - popoverWidth - SCREEN_MARGIN_PX)
    const left = Math.min(Math.max(SCREEN_MARGIN_PX, webViewOriginX + rect.left), lastLeft)

    const roomBelow = viewportHeight - keyboardCover - caretBottom - gap - SCREEN_MARGIN_PX
    const roomAbove = caretTop - gap - Math.max(topInset, SCREEN_MARGIN_PX)
    const maxHeightIn = (room: number) => Math.max(0, Math.min(popoverHeightEstimate, room))
    if (roomBelow >= popoverHeightEstimate || roomBelow >= roomAbove) {
        return { top: caretBottom + gap, left, maxHeight: maxHeightIn(roomBelow) }
    }
    const bottom = Math.max(keyboardCover + SCREEN_MARGIN_PX, viewportHeight - (caretTop - gap))
    return { bottom, left, maxHeight: maxHeightIn(roomAbove) }
}
