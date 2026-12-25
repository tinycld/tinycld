// The focus after a change of page, on web. The native one is in `page-focus.native.ts`. Without it, the focus is on `body`
// or on a bar of the frame: a user of the keyboard starts at the top of the document, and a screen reader says nothing.
import type { PageReader } from '@tinycld/core/client/internal/lib/page-focus-reader'
import { pageOnItsWay } from '@tinycld/core/client/internal/lib/page-moves'
import {
    canTakeFocus,
    hasOpenLayer,
    isInLayer,
    isInSameLayer,
    isLayerOpen,
    isUncovered,
    setPageFocus,
} from '@tinycld/core/client/ui/overlay/focus'
import { type RefObject, useCallback, useEffect, useRef } from 'react'
import type { HostInstance, TextInstance } from 'react-native'

type PageNode = HostInstance | null

const elementOf = (node: PageNode) => node as unknown as HTMLElement | null

/** The region of the page: the content between the bars of the frame, or a page with no frame. */
let region: HTMLElement | null = null
/** The main headings that are on the screen, the newest one last. */
let headings: readonly HTMLElement[] = []
let page: PageReader = { isKnown: () => true, readPath: () => '' }

/** The last element that the user used, or that got the focus here. When it goes away, its focus is lost. */
let anchor: Element | null = null
/** The press since the last change of the address. */
let press: Press | null = null
/** The press that made the last change of page. */
let cause: Press | null = null
/** The heading of the new page did not come yet, and the user did nothing since the change. */
let isHeadingAwaited = false
/** The page changed while a layer was open. The end of the layer then moves the focus. */
let isWaiting = false
/** The next change of page is a Back or a Forward. */
let isBackExpected = false
let isWayBack = false
/**
 * What has the focus of new content (`showContent`), until the shell tells about the change of page that it came with.
 * With an open layer, what gets it at the end of the layer.
 */
let content: HTMLElement | null = null
/** The opener of a layer that closed while another page is on its way. It gets the focus when that page does not come. */
let held: HTMLElement | null = null
/** The opener that got its focus back, until the next act of the user. */
let returned: HTMLElement | null = null

const currentHeading = () => headings.at(-1)

interface Press {
    element: Element
    /** At the press: the layer can be closed by the change of page. */
    isInLayer: boolean
    /** At the press. A list that stays beside its detail has the same one after the change of page. */
    heading: HTMLElement | undefined
    text: string | null | undefined
}

const hasSameHeading = ({ heading, text }: Press) =>
    heading === currentHeading() && text === heading?.textContent

const PRESSABLE = 'a[href], button, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])'

/** What finds an element again: a page that comes back has new elements. */
interface Mark {
    tag: string
    testId: string | null
    href: string | null
    /** The place among the elements that have the same three values. */
    index: number
}

/** The last press on each path. */
const marks = new Map<string, Mark>()
const MAX_MARKS = 50

const alike = ({ tag, testId, href }: Omit<Mark, 'index'>) =>
    [...document.querySelectorAll<HTMLElement>(tag)].filter(
        element =>
            element.getAttribute('data-testid') === testId && element.getAttribute('href') === href
    )

function noteMark(element: HTMLElement): void {
    const path = page.readPath()
    marks.delete(path)
    const tag = element.localName
    const testId = element.getAttribute('data-testid')
    const href = element.getAttribute('href')
    if (testId === null && href === null) return
    const index = alike({ tag, testId, href }).indexOf(element)
    marks.set(path, { tag, testId, href, index })
    if (marks.size > MAX_MARKS) marks.delete([...marks.keys()][0])
}

const EDITABLE = 'input, textarea, select'

/** The user types in it. The first save of a new record changes the address and the heading, and it must not end that. */
const isEditable = (element: Element | null) =>
    element instanceof HTMLElement && (element.isContentEditable || element.matches(EDITABLE))

function notePress({ target }: Event): void {
    if (!(target instanceof Element)) return
    const element = target.closest<HTMLElement>(PRESSABLE)
    anchor = element ?? target
    const isWithLayer = target instanceof HTMLElement && isInLayer(target)
    const isPress = element !== null && !isEditable(target)
    // In a layer, Enter in a field or a row that takes no Tab can open a page too
    if (!isPress && !isWithLayer) return
    const heading = currentHeading()
    press = {
        element: element ?? target,
        isInLayer: isWithLayer,
        heading,
        text: heading?.textContent,
    }
    if (isPress) noteMark(element)
}

function noteKey(event: KeyboardEvent): void {
    // A key that the user holds since the page before
    if (event.repeat) return
    noteAct()
    if (event.target instanceof Element) anchor = event.target
    // An element with no role gets no `click` for it: React Native Web calls `onPress` itself
    if (event.key === 'Enter' || event.key === ' ') notePress(event)
}

/** The user works in the page, so a heading that comes later must not take the focus. */
function noteAct(): void {
    isHeadingAwaited = false
    returned = null
    // An open layer can be the question of a guard of unsaved work, which held the page. Its backdrop answers it too.
    if (!hasOpenLayer()) held = null
}

/** Native only: the web hears each act on the document. */
export const userActed = () => {}

let userOfMarks: string | null = null

/** Another user must not find them: a test id can have a value of a record in it. */
export function keepPressesOf(userId: string | null): void {
    if (userId !== userOfMarks) marks.clear()
    userOfMarks = userId
}

const isHidden = (element: Element) => element.closest('[aria-hidden="true"], [inert]') !== null

function pressedBefore(): HTMLElement | undefined {
    const mark = isWayBack ? marks.get(page.readPath()) : undefined
    const element = mark && alike(mark)[mark.index]
    return element && !isHidden(element) ? element : undefined
}

/** `tabindex` lets an element take the focus from code only. A script moved the focus there, so it has no ring. */
function focusText(element: HTMLElement, preventScroll = true): void {
    element.tabIndex = -1
    element.style.outline = 'none'
    // A heading that stays while its text changes: a screen reader reads only an element that gets the focus
    if (document.activeElement === element) element.blur()
    element.focus({ preventScroll })
}

function focusRegion(element: HTMLElement): void {
    // First, because the end of the older focus takes the two attributes away
    element.blur()
    element.setAttribute('aria-label', document.title)
    focusText(element)
    // With them, each press on a plain text of the page would put the focus on the region
    const release = () => {
        element.removeAttribute('tabindex')
        element.removeAttribute('aria-label')
    }
    element.addEventListener('blur', release, { once: true })
}

const isNowhere = (active: Element | null) =>
    active === null || active === document.body || isHidden(active)

/** True when the focus is on an element that the user or the new page chose. */
function isChosen(active: Element | null, isNewPage: boolean): boolean {
    if (isNowhere(active) || active === region) return false
    if (headings.some(heading => heading === active)) return false
    if (!region?.contains(active)) return !isNewPage
    if (cause === null || hasSameHeading(cause) || isEditable(active)) return true
    // The link of a sidebar, which stays while the page beside it is a new one
    if (active === cause.element) return false
    return !(cause.isInLayer && active === returned)
}

/** True when a row of a layer opened another page, so the opener of the layer is no more what the user works with. */
const isLeft = (opener: HTMLElement) =>
    cause?.isInLayer === true && !hasSameHeading(cause) && !isEditable(opener)

/** True when new content waits, and no layer is above it any more. */
const isContentFree = () => content?.isConnected === true && isUncovered(content)

function takeContent(): boolean {
    if (content === null || !isContentFree()) return false
    focusContent(content)
    content = null
    return true
}

function moveFocus({ isNewPage }: { isNewPage: boolean }): void {
    const isTaken = takeContent()
    if (hasOpenLayer()) {
        isWaiting ||= isNewPage
        return
    }
    isWaiting = false
    held = null
    content = null
    if (isTaken) return
    const active = document.activeElement
    if (isChosen(active, isNewPage)) {
        // The detail beside a list can still get a heading of its own
        isHeadingAwaited = active === cause?.element
        return
    }
    const before = pressedBefore()
    if (before === undefined) {
        focusStart()
        return
    }
    isHeadingAwaited = false
    anchor = before
    before.focus()
}

/** The field that has the focus. */
export function fieldInUse(): HTMLElement | null {
    const active = document.activeElement
    return active instanceof HTMLElement && isEditable(active) ? active : null
}

function focusContent(element: HTMLElement): void {
    isHeadingAwaited = false
    anchor = element
    if (document.activeElement === element) return
    if (isEditable(element)) element.focus()
    // It scrolls: the content can be long, and the user can be at its end
    else focusText(element, false)
}

/** New content with a heading of its own. A field that has the focus, and is not `before`, took it with the content. */
function showContent(node: PageNode, before: HTMLElement | null): void {
    const heading = elementOf(node)
    if (heading === null) return
    const field = fieldInUse()
    const isNew = field !== null && field !== before && isInSameLayer(field, heading)
    const target = isNew ? field : heading
    content = target
    if (!isUncovered(target)) return
    // The same heading for another step: a screen reader reads only an element that gets the focus
    if (document.activeElement === heading) heading.blur()
    focusContent(target)
    // In a change of page, `pageChanged` comes directly after this. A layer has no part in it.
    if (page.isKnown() || isInLayer(target)) content = null
}

/**
 * The function that gives the focus to the heading of new content. `before`: `fieldInUse` before the change. The count of
 * `autoFocus` fields is for native: a browser focuses such a field before the effect of the heading.
 */
export const useShowContent = (ref: RefObject<TextInstance | null>) =>
    useCallback(
        (before: HTMLElement | null, _asked: number) => showContent(ref.current, before),
        [ref]
    )

/** The start of the page. */
function focusStart(): void {
    const heading = currentHeading()
    isHeadingAwaited = heading === undefined
    anchor = heading ?? region
    if (heading) focusText(heading)
    else if (region) focusRegion(region)
}

/** The ref of the region of the page. */
export function setPageRegion(node: PageNode): () => void {
    const element = elementOf(node)
    region = element
    return () => {
        if (region === element) region = null
    }
}

/**
 * A page that loads its data later has its heading after the change of page. The focus then goes on to it from the region.
 * It also goes to a heading that takes the place of what the user used, as after a sign-in.
 */
function followHeading(): void {
    const isLost = anchor !== null && !anchor.isConnected
    if (isHeadingAwaited || isLost) moveFocus({ isNewPage: false })
}

function addHeading(element: HTMLElement): () => void {
    headings = [...headings, element]
    // In a change of page, `pageChanged` comes directly after this
    if (page.isKnown()) followHeading()
    return () => {
        headings = headings.filter(other => other !== element)
    }
}

/** The ref of the main heading of a page. */
export function usePageHeading() {
    const ref = useRef<TextInstance>(null)
    useEffect(() => {
        const element = elementOf(ref.current)
        return element ? addHeading(element) : undefined
    }, [])
    return ref
}

/** Another path is on the screen. */
export function pageChanged(): void {
    isWayBack = isBackExpected
    isBackExpected = false
    cause = press
    press = null
    moveFocus({ isNewPage: true })
}

/** Another query is on the same path. */
export function pageStayed(): void {
    press = null
    forgetContent()
    giveBack()
}

/** Not the content that waits for the end of a layer. */
function forgetContent(): void {
    if (!hasOpenLayer()) content = null
}

/** The first page is there, or the landing page of the start sent the user on. A user who signed in has no focus now. */
export function pageLoaded(): void {
    forgetContent()
    followHeading()
}

/** Before a Back of the app: One shows the page first, and the browser tells the Back only after it. */
export function expectBack(): void {
    isBackExpected = true
}

/** A guard of unsaved work held the Back, and the user stays. */
export function forgetBack(): void {
    isBackExpected = false
}

export function setPageReader(reader: PageReader): void {
    page = reader
}

function hold(opener: HTMLElement, end: Promise<boolean>): void {
    held = opener
    void end.then(isMoved => {
        if (!isMoved) giveBack()
    })
}

/**
 * To the held opener, or to the start of the page when that one is gone. `isFree` tells that nobody chose the element that
 * has the focus now.
 */
function giveBack(isFree = () => isNowhere(document.activeElement)): void {
    if (held === null) return
    const opener = held
    const end = pageOnItsWay()
    if (end !== null) {
        hold(opener, end)
        return
    }
    held = null
    if (!isFree()) return
    if (canTakeFocus(opener)) opener.focus()
    else focusStart()
}

setPageFocus({
    takes(opener) {
        // New content came below the layer
        if (isContentFree()) {
            moveFocus({ isNewPage: isWaiting })
            return true
        }
        // The region has no `tabindex` now
        const isRegion = opener !== null && opener === region
        const isLost = opener !== null && (isRegion || !canTakeFocus(opener))
        // It goes to the layer below. A layer that closes together with this one gives the focus to nothing, so an opener
        // that is lost does not wait for it.
        if (isLost ? isLayerOpen() : hasOpenLayer()) return false
        // The layer opened while the region had the focus
        if (isRegion) {
            isWaiting = false
            focusStart()
            return true
        }
        if (isWaiting) {
            // The page has an element that a dialog with its own address came from
            if (opener !== null && !isLost && region?.contains(opener) && !isLeft(opener))
                return false
            moveFocus({ isNewPage: true })
            return true
        }
        const end = pageOnItsWay()
        if (opener !== null && end !== null) {
            hold(opener, end)
            return true
        }
        // The layer can still have the focus, while it slides out
        const isFree = () => true
        if (isLost) {
            held ??= opener
            giveBack(isFree)
            return true
        }
        // The question of a guard of unsaved work opened while nothing had the focus
        if (opener === null) giveBack(isFree)
        returned = opener
        return false
    },
    layerCloses(surface) {
        if (surface?.contains(content)) content = null
    },
    layerClosed(surface) {
        // The user chose a field after the content came, and this closed the layer. Content
        // below the layer of the field still waits for the end of that layer
        const field = fieldInUse()
        const isChosen =
            field !== null && field !== content && isUncovered(field) && !surface?.contains(field)
        if (isChosen && content && isInSameLayer(field, content)) content = null
        if (isWaiting || isContentFree()) moveFocus({ isNewPage: isWaiting })
    },
})

function decoded(path: string): string {
    try {
        return decodeURIComponent(path)
    } catch {
        return path
    }
}

// The document of a server render has no events. In the capture phase, because an element can stop the event.
globalThis.document?.addEventListener('pointerdown', noteAct, { capture: true })
globalThis.document?.addEventListener('click', notePress, { capture: true })
globalThis.document?.addEventListener('keydown', noteKey, { capture: true })
globalThis.addEventListener?.(
    'popstate',
    () => {
        // The same path: the end of a Back of the app, or only another query
        if (decoded(location.pathname) !== decoded(page.readPath())) isBackExpected = true
    },
    { capture: true }
)
