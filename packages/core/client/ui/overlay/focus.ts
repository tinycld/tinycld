import { log } from '@tinycld/core/client/lib/logger'
import { type RefObject, useEffect, useInsertionEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { useBlurOnOpen } from './hold-native-focus'

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), ' +
    'select:not([disabled]), [tabindex]:not([tabindex="-1"]), [role="menuitem"]'

function focusables(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        element => element.getAttribute('aria-disabled') !== 'true'
    )
}

interface UseFocusTrapOptions {
    isActive: boolean
    /**
     * The layer's node, as STATE from a callback ref rather than a ref
     * object: a layer portals into a host and may mount a commit after its
     * component does, and an effect keyed on a ref object would run once,
     * see null, and never come back.
     */
    container: HTMLElement | null
    /** Focused on open instead of the first focusable. */
    initialFocusRef?: RefObject<{ focus: () => void } | null>
    /** Keep Tab inside the container. Off for a menu, whose focus is roving. */
    trap?: boolean
    /**
     * Give focus back to whatever had it before the layer opened. Read when
     * the layer closes: changing it while the layer is open restores nothing.
     */
    restore?: boolean
    /**
     * Moves the focus itself when the layer closes, in place of giving it
     * back to the element that had it before: for a layer whose opener may
     * be gone by then (an action that re-renders the screen).
     *
     * On web it is called one frame after the layer closes or unmounts, only
     * when the focus is then on the body, on nothing, on a backdrop, or still
     * inside the closing layer (a Sheet sliding out) — the same rules as the default
     * restore — and also when the opener is no longer in the document. On
     * native, which has no default restore, it is called one frame after the
     * layer closes or unmounts. A change of the other options while the layer
     * stays open does not call it.
     *
     * It also runs when the layer's owner unmounts while the layer is open,
     * with no close (browser Back from a screen with an open Dialog), so the
     * next screen may already be up: focus only refs of your own screen,
     * never an element found by a query. An error it throws is logged
     * (`core.overlay.focus`) and goes no further.
     */
    onRestoreFocus?: () => void
    /**
     * Native: the field that has the focus keeps it when the layer opens. For a layer that only shows something while the
     * user types on, such as a tooltip.
     */
    leavesFocus?: boolean
}

const nextFrame = (cb: () => void) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(cb)
    else setTimeout(cb, 0)
}

// The owner's code runs from a frame callback, where a throw is uncaught (on
// native in a release build that can end the app): report it instead.
function callRestoreFocus(onRestoreFocus: () => void) {
    try {
        onRestoreFocus()
    } catch (err) {
        log.error('core.overlay.focus', err)
    }
}

const AUTOFOCUS_SELECTOR = '[data-autofocus="true"]'

/**
 * The `dataSet` for an input that takes `autoFocus`: the caller's own, plus
 * the `data-autofocus` marker when `autoFocus` is set. react-native-web hands
 * `autoFocus` to React DOM, which focuses the input at mount and writes no
 * attribute; a popover surface is still hidden at that mount, so the focus is
 * lost, and the marker is how the surface finds the input when it shows.
 */
export function autoFocusDataSet({
    autoFocus,
    dataSet,
}: {
    autoFocus?: boolean | null
    dataSet?: Record<string, string | number | undefined>
}) {
    if (!autoFocus) return dataSet
    return { ...dataSet, autofocus: 'true' }
}

/**
 * Focus `initial` if given, else — unless the focus is already inside — the
 * input that asked for focus (`autoFocusDataSet`), else the container's first
 * focusable, else the container itself. Web only.
 */
export function moveFocusIn(container: HTMLElement, initial?: { focus: () => void } | null) {
    if (Platform.OS !== 'web') return
    if (initial) initial.focus()
    else if (!container.contains(document.activeElement)) {
        const asked = container.querySelector<HTMLElement>(AUTOFOCUS_SELECTOR)
        const target = asked ?? focusables(container)[0]
        if (target) target.focus()
        else container.focus()
    }
}

/**
 * Calls `run` now, or when the enter animation of `container` starts: until
 * then Reanimated keeps the element hidden on web, and the browser gives no
 * focus to a hidden element. The function it returns cancels the call.
 */
function whenVisible(container: HTMLElement, run: () => void): () => void {
    if (getComputedStyle(container).visibility !== 'hidden') {
        run()
        return () => {}
    }
    const onStart = (event: AnimationEvent) => {
        if (event.target !== container) return
        container.removeEventListener('animationstart', onStart)
        run()
    }
    container.addEventListener('animationstart', onStart)
    return () => container.removeEventListener('animationstart', onStart)
}

/**
 * Focus for a layer on web: move it in on open, keep it in while open, hand
 * it back on close. Native has no focus ring to manage: there an open only
 * takes the focus from the field that has it (`useBlurOnOpen`), and a close
 * gives it to nothing. An input in the layer that has `autoFocus` gets the
 * focus, so no layer needs a timer for it.
 */
export function useLayerFocus({
    isActive,
    container,
    initialFocusRef,
    trap = true,
    restore = true,
    onRestoreFocus,
    leavesFocus = false,
}: UseFocusTrapOptions) {
    useBlurOnOpen(isActive && !leavesFocus)
    // The latest options, read at close. The restore belongs to the close
    // alone: an effect keyed on them would run its cleanup, and so restore
    // the focus, whenever one changed while the layer stayed open (an inline
    // callback on every render, a portal that re-mounts the surface).
    const onRestoreFocusRef = useRef(onRestoreFocus)
    onRestoreFocusRef.current = onRestoreFocus
    const restoreRef = useRef(restore)
    restoreRef.current = restore
    const containerRef = useRef(container)
    containerRef.current = container

    // On web, `restoreOnClose` does it. In development, StrictMode runs the
    // cleanup of a layer that opens, and the effect again at once: the layer is
    // still open in the next frame.
    const isOpenRef = useRef(false)
    useEffect(() => {
        if (Platform.OS === 'web' || !isActive) return
        isOpenRef.current = true
        return () => {
            isOpenRef.current = false
            if (!restoreRef.current) return
            nextFrame(() => {
                const latest = onRestoreFocusRef.current
                if (latest && !isOpenRef.current) callRestoreFocus(latest)
            })
        }
    }, [isActive])

    // React focuses an `autoFocus` input as it puts the surface on the page,
    // and only an insertion effect runs before that.
    const activeAtOpenRef = useRef<HTMLElement | null>(null)
    useInsertionEffect(() => {
        if (Platform.OS !== 'web' || !isActive || typeof document === 'undefined') return
        activeAtOpenRef.current = document.activeElement as HTMLElement | null
    }, [isActive])

    // Keyed on `isActive` alone. In the commit that closes one layer and opens
    // another, the cleanup of the first runs before this.
    useEffect(() => {
        if (Platform.OS !== 'web' || !isActive || typeof document === 'undefined') return
        const previous = originOf(surfaceOfBackdrop(activeAtOpenRef.current)).opener
        open = [...open, containerRef]
        return () => {
            open = open.filter(other => other !== containerRef)
            if (!restoreRef.current) return
            restoreOnClose(previous, containerRef.current, onRestoreFocusRef)
        }
    }, [isActive])

    useEffect(() => {
        if (Platform.OS !== 'web' || !isActive || typeof document === 'undefined') return
        if (!container) return

        const cancelMove = whenVisible(container, () =>
            moveFocusIn(container, initialFocusRef?.current)
        )

        const onKeyDown = (event: KeyboardEvent) => {
            if (!trap || event.key !== 'Tab') return
            const items = focusables(container)
            if (items.length === 0) {
                event.preventDefault()
                return
            }
            const first = items[0]
            const last = items[items.length - 1]
            const active = document.activeElement
            // A click on plain text focuses the container itself, and what is
            // before it in the document is the page behind the layer.
            const isAtStart = active === first || active === container
            if (event.shiftKey && (isAtStart || !container.contains(active))) {
                event.preventDefault()
                last.focus()
            } else if (!event.shiftKey && (active === last || !container.contains(active))) {
                event.preventDefault()
                first.focus()
            }
        }
        container.addEventListener('keydown', onKeyDown)
        return () => {
            cancelMove()
            container.removeEventListener('keydown', onKeyDown)
        }
    }, [isActive, container, initialFocusRef, trap])
}

/** The surfaces of the open layers, the last one on top. */
let open: readonly RefObject<HTMLElement | null>[] = []

/**
 * A press on a backdrop can open a question above its layer. The layer then has the focus, and not its backdrop. When
 * the press closes the layer and opens the next one, the layer is a closing one.
 */
function surfaceOfBackdrop(active: HTMLElement | null) {
    if (!isBackdrop(active)) return active
    const closed = closing.at(-1)
    if (closed) return closed.container
    const surface = open.at(-1)?.current
    // An element with no `tabindex` takes no focus
    return surface?.hasAttribute('tabindex') ? surface : active
}

interface ClosingLayer {
    container: HTMLElement
    opener: HTMLElement | null
    onRestoreFocusRef: RefObject<(() => void) | undefined>
    /** Its owner moved the focus, for this layer or for a question above it. */
    isAnswered: boolean
}

/** The layers that closed in this frame, each with the element that opened it. */
let closing: readonly ClosingLayer[] = []

/**
 * The element that gets the focus back from a layer that opens now. A layer
 * that opens from a row of a closing one (the help search, whose row opens the
 * drawer) takes the opener of the closing one: the row is gone by then. That
 * opener can be in a closing layer too (a menu in a dialog, whose row closes
 * both), and then the opener of the outer layer counts. `outermost` is that
 * layer, if there is one.
 */
function originOf(
    active: HTMLElement | null,
    layers: readonly ClosingLayer[] = closing,
    outermost?: ClosingLayer
): { opener: HTMLElement | null; outermost?: ClosingLayer } {
    const isGone = active === null || active === document.body || !active.isConnected
    const layer =
        layers.find(({ container }) => container.contains(active)) ??
        (isGone ? layers.at(-1) : undefined)
    if (layer === undefined) return { opener: active, outermost }
    return originOf(
        layer.opener,
        layers.filter(other => other !== layer),
        layer
    )
}

/**
 * Web: at the layer's close, hand the focus back to `previous` (or call the
 * owner's `onRestoreFocus`), if nothing else has claimed it.
 */
function restoreOnClose(
    previous: HTMLElement | null,
    container: HTMLElement | null,
    onRestoreFocusRef: RefObject<(() => void) | undefined>
) {
    // A layer whose surface never mounted never took the focus.
    if (!container) return
    const closed: ClosingLayer = {
        container,
        opener: previous,
        onRestoreFocusRef,
        isAnswered: false,
    }
    const closedBefore = closing
    closing = [...closing, closed]
    nextFrame(() => {
        closing = closing.filter(layer => layer !== closed)
    })
    // An answer can close the question and the layer below it. A Sheet below is
    // still there while it slides out, but the focus in it would go with it. So
    // the question restores for the lower layer, whose own restore finds the
    // focus in the question. Either of the two can close first.
    const origin = () =>
        originOf(
            previous,
            [...closedBefore, ...closing].filter(layer => layer !== closed)
        )
    // Hand focus back ONLY if nothing else has claimed it. A menu row
    // may act by moving focus somewhere new — a "Rename" row mounts an
    // autoFocus input — and that focus lands
    // BEFORE this layer unmounts. Restoring unconditionally stole it
    // back, blurring the new field one frame after it appeared; an
    // input that commits on blur then closed itself, so the row looked
    // dead. Focus still inside the closing layer (or dropped to body)
    // means no one else wanted it, which is when restoring is right.
    if (!isUnclaimed(container)) return

    // Deferred a frame: a modal layer holds the rest of the app
    // `inert` while it is open, and the re-render that drops it
    // commits AFTER this cleanup. Focusing an element that is still
    // inert silently does nothing, and focus falls to the body — so
    // wait for the removal to land. Re-check on the way in, because a
    // frame is long enough for something else to claim focus. A Sheet
    // stays in the document while it slides out, with the focus still
    // inside it, so the re-check counts that as unclaimed too.
    nextFrame(() => {
        if (!isUnclaimed(container)) return
        if (askOwner(closed)) return
        const { opener, outermost } = origin()
        if (outermost && askOwner(outermost)) return
        if (opener?.isConnected) opener.focus()
    })
}

/** Calls the `onRestoreFocus` of the layer one time. False when it has none. */
function askOwner(layer: ClosingLayer): boolean {
    const onRestoreFocus = layer.onRestoreFocusRef.current
    if (!onRestoreFocus) return false
    if (!layer.isAnswered) {
        layer.isAnswered = true
        callRestoreFocus(onRestoreFocus)
    }
    return true
}

/**
 * For the backdrop of each layer. A press on it puts the browser's focus on it, outside of the surface, but the user
 * chose nothing there: it does not count as a claim.
 */
export const BACKDROP_PROPS = { dataSet: { overlayBackdrop: 'true' } } as object

function isUnclaimed(container: HTMLElement) {
    const active = document.activeElement as HTMLElement | null
    if (!active || active === document.body || container.contains(active)) return true
    // Of any layer: a press outside a menu in a dialog lands on the backdrop of the dialog
    return isBackdrop(active)
}

function isBackdrop(element: HTMLElement | null) {
    return element?.dataset.overlayBackdrop === 'true'
}
