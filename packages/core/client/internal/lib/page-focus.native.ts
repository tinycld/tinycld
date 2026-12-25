// The cursor of the screen reader after a change of page, on native. iOS moves it itself in a stack: a push and a pop of
// `UINavigationController` tell VoiceOver about the new screen. Nothing does it for a `Slot`, which only changes the views,
// and nothing on Android: `react-native-screens` only hides the page below.
import { IsFocusedContext, NavigationContext } from '@react-navigation/native'
import type { PageReader } from '@tinycld/core/client/internal/lib/page-focus-reader'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useIsInLayer } from '@tinycld/core/client/ui/overlay/escape'
import { isPageCovered, onPageUncovered } from '@tinycld/core/client/ui/overlay/front-layer'
import { setPagePath } from '@tinycld/core/client/ui/overlay/page-path'
import { autoFocusFieldCount, isUserField } from '@tinycld/core/client/ui/overlay/user-field'
import { type RefObject, use, useCallback, useEffect, useInsertionEffect, useRef } from 'react'
import { type HostInstance, Platform, TextInput, type TextInstance } from 'react-native'

type Heading = HostInstance

/** Each main heading, also of the pages below in a stack. */
let mounted: readonly Heading[] = []
/** The main headings of the page that shows, the newest one last. */
let headings: readonly Heading[] = []
/** The heading at the end of the last change of page, and all that were there then. */
let last: { heading: Heading | undefined; mounted: readonly Heading[] } = {
    heading: undefined,
    mounted: [],
}
/** The page changed, and its heading did not come yet, or a layer covers it. */
let isWanted = false
/** The heading that got the cursor, until its screen is at its place. */
let moved: Heading | null = null
/** The heading of new content, which waits for the end of a layer. Its ref is empty when the content is gone by then. */
let waiting: RefObject<Heading | null> | null = null
/** New content came with the change of page, and it chose the place of the cursor. */
let isContentShown = false
let isPageKnown = () => true
/** For each main heading of a page: `autoFocusFieldCount` before it came onto the screen. */
const askedBefore = new WeakMap<Heading, number>()

const without = (list: readonly Heading[], heading: Heading) =>
    list.filter(other => other !== heading)

/** True for a push, which keeps the page before, and for a pop, which shows a page that was there. */
function isMoveOfStack(heading: Heading): boolean {
    return (
        last.mounted.includes(heading) ||
        (last.heading !== undefined && mounted.includes(last.heading))
    )
}

function moveCursor(): void {
    if (isPageCovered()) return
    const shown = waiting?.current ?? null
    waiting = null
    if (isContentShown || shown !== null) {
        endOfContent(shown)
        return
    }
    const heading = headings.at(-1)
    if (!isWanted || heading === undefined) return
    isWanted = false
    // Only a parameter of the page changed, and the cursor stays where it is
    if (heading === last.heading) return
    const isDoneByIOS = Platform.OS === 'ios' && isMoveOfStack(heading)
    last = { heading, mounted }
    if (isDoneByIOS) return
    moved = heading
    giveCursor(heading)
}

/** The main heading of the page does not take the cursor from new content. */
function endOfContent(heading: Heading | null): void {
    isContentShown = false
    isWanted = false
    last = { heading: headings.at(-1), mounted }
    if (heading === null) return
    moved = heading
    giveCursor(heading)
}

/** The field of the user that has the focus. Not an input of the app, as the one that holds the focus in a layer. */
export function fieldInUse(): HostInstance | null {
    const input = TextInput.State.currentlyFocusedInput()
    return input != null && isUserField(input) ? input : null
}

/** New content with a heading of its own. A field with `autoFocus` that came with it keeps the cursor. */
function showContent(
    ref: RefObject<Heading | null>,
    before: HostInstance | null,
    asked: number,
    isInLayer: boolean
): void {
    const heading = ref.current
    if (heading === null) return
    const hasNewField = autoFocusFieldCount(isInLayer) !== asked
    if (!hasNewField && !isInLayer && isPageCovered()) {
        waiting = ref
        return
    }
    // In a change of page, `pageChanged` comes directly after this. A layer has no part in it.
    isContentShown = !isInLayer && !isPageKnown()
    if (hasNewField || !isFieldFree(before)) return
    moved = heading
    giveCursor(heading, before, isInLayer)
}

/**
 * The function that gives the cursor to the heading of new content. `before`, `asked`: `fieldInUse` and
 * `autoFocusFieldCount` before the change.
 */
export function useShowContent(ref: RefObject<TextInstance | null>) {
    // The step of a page below another one can change, as after a slow save
    const isShown = use(IsFocusedContext) !== false
    const isInLayer = useIsInLayer()
    useScreenShown(ref)
    return useCallback(
        (before: HostInstance | null, asked: number) => {
            if (isShown) showContent(ref, before, asked, isInLayer)
        },
        [ref, isShown, isInLayer]
    )
}

/** True with no field in use, or still the one from before the change. */
function isFieldFree(before: HostInstance | null): boolean {
    const field = fieldInUse()
    return field === null || field === before
}

/** Not while the user types, and not from a field with `autoFocus`, also one that came with the heading of the page. */
function giveCursor(heading: Heading, before: HostInstance | null = null, isInLayer = false): void {
    const asked = autoFocusFieldCount(isInLayer)
    const askedWithPage = askedBefore.get(heading)
    if (askedWithPage !== undefined && askedWithPage !== asked) return
    const isFree = () => isFieldFree(before) && autoFocusFieldCount(isInLayer) === asked
    if (isFree()) moveFocus(heading, isFree)
}

/** The user works in the page, so a heading that comes later must not take the cursor. */
export function userActed(): void {
    isWanted = false
    moved = null
}

function showHeading(heading: Heading): () => void {
    headings = [...headings, heading]
    if (isWanted) moveCursor()
    else if (isPageKnown()) last = { heading, mounted }
    return () => {
        headings = without(headings, heading)
    }
}

function mountHeading(heading: Heading): () => void {
    mounted = [...mounted, heading]
    return () => {
        mounted = without(mounted, heading)
    }
}

/** Android gives the cursor to no view of a screen that is not attached yet, so the first try can have no effect. */
function screenShown(heading: Heading): void {
    if (Platform.OS !== 'android' || moved !== heading) return
    moved = null
    giveCursor(heading)
}

/** The ref of the main heading of a page. */
export function usePageHeading() {
    const ref = useRef<TextInstance>(null)
    // Undefined outside of all pages, as on the sign-in screen
    const isShown = use(IsFocusedContext) !== false
    const asked = useRef(0)
    // Before the layout effects of the fields of the same commit
    useInsertionEffect(() => {
        if (isShown) asked.current = autoFocusFieldCount(false)
    }, [isShown])
    useEffect(() => (ref.current ? mountHeading(ref.current) : undefined), [])
    useEffect(() => {
        const heading = ref.current
        if (!isShown || !heading) return
        askedBefore.set(heading, asked.current)
        return showHeading(heading)
    }, [isShown])
    useScreenShown(ref)
    return ref
}

/** Asks for the cursor one more time when the screen of the heading is at its place. */
function useScreenShown(ref: RefObject<TextInstance | null>): void {
    const navigation = use(NavigationContext)
    useEffect(
        () =>
            // Of the stack that holds the page. Another navigator does not send it.
            navigation?.addListener('transitionEnd' as never, () => {
                if (ref.current) screenShown(ref.current)
            }),
        [navigation, ref]
    )
}

/** Another path is on the screen. */
export function pageChanged(): void {
    isWanted = true
    if (!isContentShown) moved = null
    moveCursor()
}

/** The first page is there, or the landing page of the start sent the user on. */
export function pageLoaded(): void {
    isContentShown = false
    last = { heading: headings.at(-1), mounted }
}

/** With the same path, the cursor stays. */
export function pageStayed(): void {
    isContentShown = false
}

export function setPageReader({ isKnown, readPath }: PageReader): void {
    isPageKnown = isKnown
    setPagePath(readPath)
}

/** Web only: a stack of native keeps its pages. */
export const expectBack = () => {}

/** Web only, as `expectBack`. */
export const forgetBack = () => {}

/** Web only: a page of native has no region that can get the cursor. */
export const setPageRegion = (_node: HostInstance | null) => {}

/** Web only: a stack of native keeps its pages. */
export const keepPressesOf = (_userId: string | null) => {}

onPageUncovered(moveCursor)
