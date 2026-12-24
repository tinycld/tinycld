// The focus after a change of page, on web. The native one is in `page-focus.native.ts`. Without it, the focus is on `body`
// or on a bar of the frame: a user of the keyboard starts at the top of the document, and a screen reader says nothing.
import type { PageReader } from '@tinycld/core/client/internal/lib/page-reader'
import { hasOpenLayer, setPageFocus } from '@tinycld/core/client/ui/overlay/focus'
import { useEffect, useRef } from 'react'
import type { HostInstance, TextInstance } from 'react-native'

type PageNode = HostInstance | null

const elementOf = (node: PageNode) => node as unknown as HTMLElement | null

/** The region of the page: the content between the bars of the frame, or a page with no frame. */
let region: HTMLElement | null = null
/** The main headings that are on the screen, the newest one last. */
let headings: readonly HTMLElement[] = []
/** The heading at the end of the last change of page. */
let lastHeading: HTMLElement | undefined
/** False during the first load, which moves no focus. */
let hasActed = false
/** The page changed while a layer was open. The end of the layer then moves the focus. */
let isWaiting = false
/** The next change of page is a Back or a Forward. */
let isBackExpected = false
let isWayBack = false
let page: PageReader = { isKnown: () => true, readPath: () => '' }

const currentHeading = () => headings.at(-1)

const PRESSABLE = 'a[href], button, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])'

/** What finds an element again: a page that comes back has new elements. */
interface Press {
    tag: string
    testId: string | null
    href: string | null
    /** The place among the elements that have the same three values. */
    index: number
}

/** The last press on each path. */
const presses = new Map<string, Press>()
const MAX_PRESSES = 50
let pressed: Element | null = null

const alike = ({ tag, testId, href }: Omit<Press, 'index'>) =>
    [...document.querySelectorAll<HTMLElement>(tag)].filter(
        element =>
            element.getAttribute('data-testid') === testId && element.getAttribute('href') === href
    )

function notePress(event: Event): void {
    const target = event.target instanceof Element ? event.target : null
    const element = target?.closest<HTMLElement>(PRESSABLE) ?? null
    if (element === null) return
    hasActed = true
    pressed = element
    const path = page.readPath()
    presses.delete(path)
    const tag = element.localName
    const testId = element.getAttribute('data-testid')
    const href = element.getAttribute('href')
    // A guard of unsaved work can have stopped the Back
    if (href !== null) isBackExpected = false
    if (testId === null && href === null) return
    const index = alike({ tag, testId, href }).indexOf(element)
    presses.set(path, { tag, testId, href, index })
    if (presses.size > MAX_PRESSES) presses.delete([...presses.keys()][0])
}

let userOfPresses: string | null = null

/** Another user must not find them: a test id can have a value of a record in it. */
export function keepPressesOf(userId: string | null): void {
    if (userId !== userOfPresses) presses.clear()
    userOfPresses = userId
}

const isHidden = (element: Element) => element.closest('[aria-hidden="true"], [inert]') !== null

function pressedBefore(): HTMLElement | undefined {
    const press = isWayBack ? presses.get(page.readPath()) : undefined
    const element = press && alike(press)[press.index]
    return element && !isHidden(element) ? element : undefined
}

/** `tabindex` lets an element take the focus from code only. A script moved the focus there, so it has no ring. */
function focusText(element: HTMLElement): void {
    element.tabIndex = -1
    element.style.outline = 'none'
    // A heading that stays while its text changes: a screen reader reads only an element that gets the focus
    if (document.activeElement === element) element.blur()
    element.focus({ preventScroll: true })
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

/** True when the focus is on an element that the user or the new page chose. */
function isChosen(active: Element | null, isNewPage: boolean): boolean {
    if (active === null || active === document.body || active === region) return false
    if (headings.some(heading => heading === active) || isHidden(active)) return false
    if (!region?.contains(active)) return !isNewPage
    // The link of a sidebar, which stays while the page beside it is a new one
    return active !== pressed || currentHeading() === lastHeading
}

function moveFocus({ isNewPage }: { isNewPage: boolean }): void {
    if (hasOpenLayer()) {
        isWaiting ||= isNewPage
        return
    }
    isWaiting = false
    const isOver = isChosen(document.activeElement, isNewPage)
    lastHeading = currentHeading()
    if (isOver) return
    const before = pressedBefore()
    if (before) before.focus()
    else focusStart()
}

/** The start of the page. */
function focusStart(): void {
    const heading = currentHeading()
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

/** A page that loads its data later has its heading after the change of page. The focus then goes on to it from the region. */
function addHeading(element: HTMLElement): () => void {
    headings = [...headings, element]
    // In a change of page, `pageChanged` comes directly after this
    if (page.isKnown()) {
        if (hasActed) moveFocus({ isNewPage: false })
        else lastHeading = element
    }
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
    hasActed = true
    isWayBack = isBackExpected
    isBackExpected = false
    moveFocus({ isNewPage: true })
}

/** Before a Back of the app: One shows the page first, and the browser tells the Back only after it. */
export function expectBack(): void {
    isBackExpected = true
}

export function setPageReader(reader: PageReader): void {
    page = reader
}

setPageFocus({
    takes(opener) {
        // It goes to the layer below
        if (hasOpenLayer()) return false
        // The layer opened while the region had the focus, and the region has no `tabindex` now
        if (opener !== null && opener === region) {
            isWaiting = false
            focusStart()
            return true
        }
        // The page has an element that a dialog with its own address came from
        if (!isWaiting || (opener !== null && region?.contains(opener))) return false
        moveFocus({ isNewPage: true })
        return true
    },
    layerClosed() {
        if (isWaiting) moveFocus({ isNewPage: true })
    },
})

// The document of a server render has no events. In the capture phase, because a link can stop the event.
globalThis.document?.addEventListener('click', notePress, { capture: true })
globalThis.addEventListener?.(
    'popstate',
    () => {
        // The same path: the end of a Back of the app, or only another query
        if (location.pathname !== page.readPath()) isBackExpected = true
    },
    { capture: true }
)
