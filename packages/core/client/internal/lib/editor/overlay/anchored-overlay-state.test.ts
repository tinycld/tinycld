import type { EditorMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { describe, expect, it } from 'vitest'
import {
    type AnchoredOverlayRequest,
    anchoredOverlayReducer,
    decodeUiMessage,
    initialAnchoredOverlayState,
    keyboardCover,
    resolvePopoverPosition,
} from './anchored-overlay-state'

const RECT = { top: 100, left: 40, width: 2, height: 18, scrollX: 0, scrollY: 0 }

function open(requestId = 'req1'): AnchoredOverlayRequest {
    return { kind: 'trigger:people', requestId, rect: RECT, payload: null }
}

describe('decodeUiMessage', () => {
    it('decodes show-popover', () => {
        const message: EditorMessage = {
            namespace: 'ui',
            type: 'show-popover',
            requestId: 'req1',
            payload: { kind: 'trigger:people', rect: RECT, payload: { items: [] } },
        }
        expect(decodeUiMessage(message)).toEqual({
            type: 'show',
            request: {
                kind: 'trigger:people',
                requestId: 'req1',
                rect: RECT,
                payload: { items: [] },
            },
        })
    })

    it('UNWRAPS popover-update, so the body is not handed a payload.payload', () => {
        // The wire carries the contents alongside routing metadata; the body
        // expects only the contents. Getting this wrong renders an empty
        // popover that looks like a data problem rather than a decode bug.
        const message: EditorMessage = {
            namespace: 'ui',
            type: 'popover-update',
            requestId: 'req1',
            payload: { payload: { items: [{ id: 'u1' }] }, editorInstanceId: 'rich-1' },
        }
        expect(decodeUiMessage(message)).toEqual({
            type: 'update',
            requestId: 'req1',
            payload: { items: [{ id: 'u1' }] },
        })
    })

    it('decodes popover-exited and dismiss-on-scroll', () => {
        expect(
            decodeUiMessage({
                namespace: 'ui',
                type: 'popover-exited',
                requestId: 'req1',
                payload: null,
            })
        ).toEqual({ type: 'webview-exited', requestId: 'req1' })

        expect(
            decodeUiMessage({
                namespace: 'ui',
                type: 'popover-dismiss-on-scroll',
                payload: null,
            })
        ).toEqual({ type: 'dismiss-on-scroll' })
    })

    it('rejects a show-popover with no requestId — there would be nobody to answer', () => {
        expect(
            decodeUiMessage({
                namespace: 'ui',
                type: 'show-popover',
                payload: { kind: 'x', rect: RECT, payload: null },
            })
        ).toBeNull()
    })

    it('rejects a malformed rect rather than drawing somewhere arbitrary', () => {
        expect(
            decodeUiMessage({
                namespace: 'ui',
                type: 'show-popover',
                requestId: 'req1',
                payload: { kind: 'x', rect: { top: 'nope' }, payload: null },
            })
        ).toBeNull()
    })

    it('ignores other namespaces', () => {
        expect(
            decodeUiMessage({ namespace: 'document', type: 'show-popover', payload: null })
        ).toBeNull()
    })
})

describe('anchoredOverlayReducer', () => {
    it('opens, then re-renders on a matching update', () => {
        const shown = anchoredOverlayReducer(initialAnchoredOverlayState, {
            type: 'show',
            request: open(),
        })
        const updated = anchoredOverlayReducer(shown, {
            type: 'update',
            requestId: 'req1',
            payload: { items: [1] },
        })
        expect(updated.open?.payload).toEqual({ items: [1] })
    })

    it('drops an update for a request that is no longer open', () => {
        const shown = anchoredOverlayReducer(initialAnchoredOverlayState, {
            type: 'show',
            request: open('req1'),
        })
        const stale = anchoredOverlayReducer(shown, {
            type: 'update',
            requestId: 'req-old',
            payload: { items: [1] },
        })
        expect(stale).toBe(shown)
    })

    it('closes on a matching respond and ignores a stale one', () => {
        const shown = anchoredOverlayReducer(initialAnchoredOverlayState, {
            type: 'show',
            request: open('req1'),
        })
        expect(
            anchoredOverlayReducer(shown, { type: 'respond', requestId: 'req1' }).open
        ).toBeNull()
        expect(anchoredOverlayReducer(shown, { type: 'respond', requestId: 'other' })).toBe(shown)
    })

    it('a scroll closes whatever is open, without needing a requestId', () => {
        const shown = anchoredOverlayReducer(initialAnchoredOverlayState, {
            type: 'show',
            request: open(),
        })
        expect(anchoredOverlayReducer(shown, { type: 'dismiss-on-scroll' }).open).toBeNull()
    })

    it('a newer show replaces an open one', () => {
        const first = anchoredOverlayReducer(initialAnchoredOverlayState, {
            type: 'show',
            request: open('req1'),
        })
        const second = anchoredOverlayReducer(first, { type: 'show', request: open('req2') })
        expect(second.open?.requestId).toBe('req2')
    })
})

describe('resolvePopoverPosition', () => {
    const base = {
        rect: RECT,
        webViewOriginX: 0,
        webViewOriginY: 200,
        viewportWidth: 400,
        viewportHeight: 800,
        popoverWidth: 260,
        popoverHeightEstimate: 220,
        gap: 4,
    }

    it('sits below the anchor when there is room', () => {
        const { top } = resolvePopoverPosition(base)
        expect(top).toBe(200 + 100 + 18 + 4)
    })

    it('flips above the anchor when it would overflow the bottom', () => {
        // Its bottom edge is fixed: a `top` from the estimated height would put a small popover far above the caret
        const { top, bottom } = resolvePopoverPosition({ ...base, viewportHeight: 340 })
        expect(top).toBeUndefined()
        // The anchor's top is 200 + 100 = 300, so the popover's bottom sits a
        // gap above it: 340 - (300 - 4) = 44 up from the viewport bottom.
        expect(bottom).toBe(44)
    })

    it('anchors to the caret for a reply box at the bottom of a phone screen', () => {
        const { top, bottom } = resolvePopoverPosition({
            rect: { top: 1, left: 17, width: 2, height: 18, scrollX: 0, scrollY: 0 },
            webViewOriginX: 54,
            webViewOriginY: 674,
            viewportWidth: 402,
            viewportHeight: 874,
            popoverWidth: 260,
            popoverHeightEstimate: 320,
            gap: 4,
        })
        expect(top).toBeUndefined()
        // Caret top is 674 + 1 = 675; 874 - (675 - 4) = 203.
        expect(bottom).toBe(203)
    })

    it('opens above a caret that has no room over the keyboard', () => {
        const cover = keyboardCover(800, { screenY: 500 })
        expect(cover).toBe(300)
        const { top, bottom } = resolvePopoverPosition({ ...base, keyboardCover: cover })
        expect(top).toBeUndefined()
        // Still from the bottom of the window: 800 - (300 - 4)
        expect(bottom).toBe(504)
    })

    it('takes no room for a keyboard that is away or that the window leaves out', () => {
        expect(keyboardCover(800, undefined)).toBe(0)
        expect(keyboardCover(800, { screenY: 0 })).toBe(0)
        expect(keyboardCover(500, { screenY: 500 })).toBe(0)
    })

    it('never runs off the top when the caret is near it', () => {
        const { top, maxHeight } = resolvePopoverPosition({
            ...base,
            rect: { ...RECT, top: 0 },
            webViewOriginY: 0,
            viewportHeight: 100,
        })
        // Below the caret, the side with the room
        expect(top).toBeGreaterThanOrEqual(8)
        expect(maxHeight).toBeLessThanOrEqual(100 - (top ?? 0))
    })

    const SCREENS = [
        { name: 'iPhone SE', width: 375, height: 667, keyboardTop: 407 },
        { name: '844 high', width: 390, height: 844, keyboardTop: 508 },
    ]
    const PLACES = SCREENS.flatMap(screen =>
        [false, true].flatMap(hasKeyboard => {
            const bottom = hasKeyboard ? screen.keyboardTop : screen.height
            const carets = {
                'near the top': 30,
                'at y=150': 150,
                'in the middle': Math.round(bottom / 2),
                'directly above the keyboard or the end': bottom - 20,
            }
            return Object.entries(carets).map(([place, caretTop]) => ({
                ...screen,
                place,
                caretTop,
                hasKeyboard,
                bottom,
            }))
        })
    )

    function expectInView({
        width,
        height,
        caretTop,
        bottom: viewBottom,
    }: (typeof PLACES)[number]) {
        const { top, bottom, maxHeight } = resolvePopoverPosition({
            ...base,
            rect: { ...RECT, top: 0 },
            webViewOriginY: caretTop,
            viewportWidth: width,
            viewportHeight: height,
            popoverHeightEstimate: 320,
            keyboardCover: height - viewBottom,
        })
        // The most that a long list takes: it scrolls inside
        const listTop = top ?? height - (bottom ?? 0) - maxHeight
        const listBottom = listTop + maxHeight
        expect(listTop).toBeGreaterThanOrEqual(0)
        expect(listBottom).toBeLessThanOrEqual(viewBottom)
        const isBelow = listTop >= caretTop + RECT.height
        expect(isBelow || listBottom <= caretTop).toBe(true)
        // It takes the side with the most room, or its full height
        expect(maxHeight).toBeGreaterThanOrEqual(
            Math.min(320, Math.max(caretTop, viewBottom - caretTop - RECT.height) - 12)
        )
    }

    it.each(PLACES)('$name, keyboard $hasKeyboard: in view beside a caret $place', expectInView)

    it('leaves the status bar free above a caret in the middle', () => {
        const height = 844
        const { bottom = 0, maxHeight } = resolvePopoverPosition({
            ...base,
            rect: { ...RECT, top: 0 },
            webViewOriginY: 300,
            viewportHeight: height,
            popoverHeightEstimate: 320,
            keyboardCover: height - 508,
            topInset: 59,
        })
        expect(height - bottom - maxHeight).toBe(59)
        expect(height - bottom).toBe(296)
    })

    it('counts the status bar when it compares the two sides', () => {
        // 188 px above the caret without the status bar, and 170 px below it
        const { top, bottom } = resolvePopoverPosition({
            ...base,
            rect: { ...RECT, top: 0 },
            viewportHeight: 400,
            topInset: 59,
        })
        expect(top).toBe(200 + 18 + 4)
        expect(bottom).toBeUndefined()
    })

    it('clamps to the left edge instead of going negative', () => {
        const { left } = resolvePopoverPosition({
            ...base,
            rect: { ...RECT, left: -50 },
        })
        expect(left).toBeGreaterThanOrEqual(0)
    })

    it('clamps to the right edge so the popover stays on screen', () => {
        const { left } = resolvePopoverPosition({ ...base, rect: { ...RECT, left: 390 } })
        expect(left + base.popoverWidth).toBeLessThanOrEqual(base.viewportWidth)
    })
})
