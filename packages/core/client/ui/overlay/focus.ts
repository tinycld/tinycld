import { log } from '@tinycld/core/client/lib/logger'
import { type RefObject, useEffect, useInsertionEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { watchNewFrontLayer } from './front-layer'
import { useBlurOnOpen } from './hold-native-focus'
import { pagePath } from './page-path'

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), ' +
    'select:not([disabled]), [tabindex]:not([tabindex="-1"]), [role="menuitem"]'

function focusables(container: HTMLElement): HTMLElement[] {
    if (Platform.OS !== 'web') return []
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
    /** Focused on open instead of the first focusable. That one gets the focus when this one cannot take it. */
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
     * layer closes or unmounts, but not when the path is another one than at the
     * open: the new page takes the cursor. A change of the other options while
     * the layer stays open does not call it.
     *
     * It also runs when the layer's owner unmounts while the layer is open,
     * with no close (browser Back from a screen with an open Dialog), so the
     * next screen may already be up: focus only refs of your own screen,
     * never an element found by a query. An error it throws is logged
     * (`core.overlay.focus`) and goes no further.
     */
    onRestoreFocus?: () => void
    /**
     * The field that has the focus keeps it when the layer opens, and the layer gives none back when it closes. For a
     * layer that only shows something while the user types on, such as a tooltip.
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
 * focusable, else the container itself. The last three also when `initial`
 * takes no focus, as a disabled button. Web only.
 */
export function moveFocusIn(container: HTMLElement, initial?: { focus: () => void } | null) {
    if (Platform.OS !== 'web') return
    initial?.focus()
    if (!container.contains(document.activeElement)) {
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
    if (Platform.OS !== 'web') return () => {}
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
    const leavesFocusRef = useRef(leavesFocus)
    leavesFocusRef.current = leavesFocus
    const moveInRef = useRef(() => {})
    moveInRef.current = () => {
        if (container) moveFocusIn(container, initialFocusRef?.current)
    }

    // On web, `restoreOnClose` does it. In development, StrictMode runs the
    // cleanup of a layer that opens, and the effect again at once: the layer is
    // still open in the next frame.
    const isOpenRef = useRef(false)
    useEffect(() => {
        if (Platform.OS === 'web' || !isActive) return
        isOpenRef.current = true
        const openedAt = pagePath()
        // At the open, and not at the close: the next layer can open in the commit that closes this one
        const isCovered = watchNewFrontLayer()
        return () => {
            isOpenRef.current = false
            if (!restoreRef.current) return
            nextFrame(() => {
                // The heading of the new page got the cursor before this, and the opener is on the page that was left.
                // With a path that changes later, the heading comes after the opener, and wins. A layer that opened
                // after this one has the cursor, and the opener is below it
                if (pagePath() !== openedAt || isCovered()) return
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
        const active = surfaceOfBackdrop(activeAtOpenRef.current)
        const { opener, below } = originOf(active, layerAround(active))
        const layer: Layer = {
            containerRef,
            opener,
            below,
            restoreRef,
            onRestoreFocusRef,
            moveInRef,
            holdsFocus: !leavesFocusRef.current,
            isClosed: false,
            isAnswered: false,
        }
        open = [...open, layer]
        return () => {
            open = open.filter(other => other !== layer)
            layer.isClosed = true
            const surface = containerRef.current
            pageFocus?.layerCloses(surface)
            if (restoreRef.current && layer.holdsFocus) restoreOnClose(layer, surface)
            nextFrame(() => pageFocus?.layerClosed(surface))
        }
    }, [isActive])

    useEffect(() => {
        if (Platform.OS !== 'web' || !isActive || typeof document === 'undefined') return
        if (!container || leavesFocus) return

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
    }, [isActive, container, initialFocusRef, trap, leavesFocus])
}

/** One open of a surface. */
interface Layer {
    containerRef: RefObject<HTMLElement | null>
    /** The element that gets the focus back. */
    opener: HTMLElement | null
    /**
     * The layer that `opener` is in, noted at the open. At the close the document cannot tell it any more: the content of
     * a lower layer that closed first can be gone, or in the copy that plays its exit.
     */
    below: Layer | undefined
    restoreRef: RefObject<boolean>
    onRestoreFocusRef: RefObject<(() => void) | undefined>
    /** Gives the focus to the element that takes it when the layer opens. */
    moveInRef: RefObject<() => void>
    /** False for a tooltip. */
    holdsFocus: boolean
    isClosed: boolean
    /** Its owner moved the focus, for this layer or for a question above it. */
    isAnswered: boolean
}

/** The open layers, the last one on top. */
let open: readonly Layer[] = []

/**
 * A press on a backdrop can open a question above its layer. The layer then has the focus, and not its backdrop. When
 * the press closes the layer and opens the next one, the layer is a closing one.
 */
function surfaceOfBackdrop(active: HTMLElement | null) {
    if (Platform.OS !== 'web' || !isBackdrop(active)) return active
    const closed = closing.at(-1)
    if (closed) return closed.container
    const surface = open.at(-1)?.containerRef.current
    // An element with no `tabindex` takes no focus
    return surface?.hasAttribute('tabindex') ? surface : active
}

interface ClosingLayer {
    layer: Layer
    /** The ref of the layer can be empty by now. */
    container: HTMLElement
}

/** The layers that closed in this frame. */
let closing: readonly ClosingLayer[] = []

/** True until the frame after the close of the last layer: until then, the layer can give the focus back. */
export const hasOpenLayer = (): boolean => closing.length > 0 || isLayerOpen()

/** False for a layer that closed in this frame. */
export const isLayerOpen = (): boolean => topLayer() !== undefined

/** What the focus after a change of page needs from the layers (`page-focus.ts`), so that only one of the two moves it. */
interface PageFocus {
    /**
     * True when the page takes the focus in place of the opener of a layer. The opener can be gone (`canTakeFocus`). Null
     * when nothing had the focus before the layer.
     */
    takes: (opener: HTMLElement | null) => boolean
    /** Called at each close. The surface can stay in the document, as a sheet that slides out. */
    layerCloses: (surface: HTMLElement | null) => void
    /** Called one frame after each close, also when the layer gave no focus back. */
    layerClosed: (surface: HTMLElement | null) => void
}

let pageFocus: PageFocus | undefined

export function setPageFocus(of: PageFocus): void {
    pageFocus = of
}

/** The open or closing layer that `element` is in. */
function layerAround(element: HTMLElement | null): Layer | undefined {
    // A phone keeps no layer here
    if (Platform.OS !== 'web') return undefined
    const closed = closing.find(({ container }) => container.contains(element))
    return closed?.layer ?? openLayerAround(element)
}

export const isInLayer = (element: HTMLElement): boolean => layerAround(element) !== undefined

const openLayerAround = (element: HTMLElement | null) =>
    open.findLast(
        ({ containerRef }) => Platform.OS === 'web' && containerRef.current?.contains(element)
    )

/** Also true for two elements of the page. */
export const isInSameLayer = (one: HTMLElement, other: HTMLElement): boolean =>
    layerAround(one) === layerAround(other)

/** True when `element` is in the top layer, or in the page with no layer above it. */
export function isUncovered(element: HTMLElement): boolean {
    const layer = openLayerAround(element)
    if (layer === undefined) return !hasOpenLayer()
    return layer === topLayer()
}

const topLayer = () => open.findLast(({ holdsFocus }) => holdsFocus)

/** On web, Reanimated plays an exit on a copy that has the real children, and they go away with it. */
function isInExitCopy(element: HTMLElement): boolean {
    if (Platform.OS !== 'web') return false
    if ('isDummy' in element) return true
    return element.parentElement !== null && isInExitCopy(element.parentElement)
}

const isGone = (element: HTMLElement | null) =>
    element === null ||
    (Platform.OS === 'web' &&
        (element === document.body || !element.isConnected || isInExitCopy(element)))

/** False for an opener that is gone, hidden, inert or disabled. A phone gives no element to focus. */
export const canTakeFocus = (element: HTMLElement): boolean =>
    Platform.OS === 'web' &&
    !isGone(element) &&
    !element.matches(':disabled') &&
    element.closest('[inert], [aria-hidden="true"]') === null &&
    // Safari before 17.4 does not have it
    element.checkVisibility?.({ visibilityProperty: true }) !== false

interface Origin {
    opener: HTMLElement | null
    below: Layer | undefined
    /** The outermost closed layer on the way to `opener`, if there is one. */
    outermost?: Layer
}

/**
 * The element that gets the focus back in place of `opener`, which is in the
 * layer `below`. A layer that opens from a row of a closing one (the help
 * search, whose row opens the drawer) takes the opener of the closing one: the
 * row is gone by then. That opener can be in a closed layer too (a menu in a
 * dialog, whose row closes both), and then the opener of the outer layer counts.
 */
function originOf(
    opener: HTMLElement | null,
    below: Layer | undefined,
    layers: readonly Layer[] = closing.map(({ layer }) => layer),
    outermost?: Layer
): Origin {
    // A lower layer can close and open again while the one above it stays
    const isBelowClosed = below?.isClosed === true && !openLayerAround(opener)
    let closed = below
    if (!isBelowClosed) closed = isGone(opener) ? layers.at(-1) : undefined
    if (closed === undefined) return { opener, below, outermost }
    const others = layers.filter(layer => layer !== closed)
    return originOf(closed.opener, closed.below, others, closed)
}

/**
 * Web: at the layer's close, hand the focus back to its opener (or call the
 * owner's `onRestoreFocus`), if nothing else has claimed it.
 */
function restoreOnClose(layer: Layer, container: HTMLElement | null) {
    // A layer whose surface never mounted never took the focus.
    if (Platform.OS !== 'web' || !container) return
    const closed: ClosingLayer = { layer, container }
    const closedBefore = closing
    closing = [...closing, closed]
    nextFrame(() => {
        closing = closing.filter(other => other !== closed)
    })
    // An answer can close the question and the layer below it. A Sheet below is
    // still there while it slides out, but the focus in it would go with it. So
    // the question restores for the lower layer, whose own restore finds the
    // focus in the question. Either of the two can close first, also some
    // frames before the other.
    const origin = () => {
        const others = [...closedBefore, ...closing].map(other => other.layer)
        return originOf(
            layer.opener,
            layer.below,
            others.filter(other => other !== layer)
        )
    }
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
        // The question above can stay longer than this layer, and it holds the page `inert`. It restores for both
        if (hasOpenQuestion(layer)) return
        if (askOwner(layer)) return
        const { opener, outermost } = origin()
        if (outermost && askOwner(outermost)) return
        // On `body`, nothing had the focus before the layer
        const before = opener === document.body ? null : opener
        if (pageFocus?.takes(before) || before === null) return
        // The page can be scrolled by now, and can be why the layer closed: a plain focus scrolls back to the opener
        if (canTakeFocus(before)) before.focus({ preventScroll: true })
        else focusTopLayer()
    })
}

/**
 * True when a layer that was opened from this one is still open, and gives the focus back at its own close. A layer that
 * closed and opened again below this one looks the same by its `below`, but this one was opened from it.
 */
const hasOpenQuestion = (layer: Layer) =>
    open.some(({ below, holdsFocus, restoreRef, containerRef }) => {
        const surface = containerRef.current
        if (!surface || !holdsFocus || !restoreRef.current) return false
        return isOpenedFrom(below, layer) && !hasOpenerOf(layer, surface)
    })

/** `below` is of an open layer. The layers between that one and `layer` can be closed too. */
const isOpenedFrom = (below: Layer | undefined, layer: Layer): boolean =>
    below === layer || (below?.isClosed === true && isOpenedFrom(below.below, layer))

/** True when `surface` has the opener of `layer`, or of a layer below it. */
const hasOpenerOf = ({ opener, below }: Layer, surface: HTMLElement): boolean =>
    (Platform.OS === 'web' && surface.contains(opener)) ||
    (below !== undefined && hasOpenerOf(below, surface))

/** For a layer that closed above it, and whose opener is gone. */
function focusTopLayer() {
    if (Platform.OS !== 'web') return
    const top = topLayer()
    // StrictMode closes a layer as it opens: that one has the focus already
    if (top && !top.containerRef.current?.contains(document.activeElement)) top.moveInRef.current()
}

/** Calls the `onRestoreFocus` of the layer one time. False when it has none. */
function askOwner(layer: Layer): boolean {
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

/** A screen reader finds one "Close": the one of the surface, or else the backdrop. */
export function backdropName(hasCloseButton: boolean) {
    return hasCloseButton
        ? ({ accessible: false, importantForAccessibility: 'no' } as const)
        : ({ accessibilityRole: 'button', accessibilityLabel: 'Close' } as const)
}

function isUnclaimed(container: HTMLElement) {
    if (Platform.OS !== 'web') return true
    const active = document.activeElement as HTMLElement | null
    if (!active || active === document.body || container.contains(active)) return true
    // Of any layer: a press outside a menu in a dialog lands on the backdrop of the dialog
    return isBackdrop(active)
}

function isBackdrop(element: HTMLElement | null) {
    return Platform.OS === 'web' && element?.dataset.overlayBackdrop === 'true'
}
