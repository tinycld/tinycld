import { type Href, router, unstable_useIsNavigating as useIsNavigating } from 'expo-router'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { readerPresses, subscribeReaderPresses } from './reader-press'
import { useRoutePrefetch } from './route-prefetch'
import { useUrl } from './use-url'

function pathOf(href: Href): string {
    const path = typeof href === 'string' ? href : href.pathname
    return path.split(/[?#]/)[0]
}

// The press count a chain of landings started at. One landing's replace hands
// it to the landing route it opens (`/` to `/a/boards`, then to a board), so a
// press made between two steps cancels the next one too.
let handoff: { path: string; presses: number } | null = null

/**
 * Send the reader on from a landing route (`from`, such as the bare `/a/boards`)
 * to `href`, once the caller knows where; pass null until then.
 *
 * Every landing redirect goes through here, so that the reader always wins. A
 * press anywhere since the landing started cancels it, even one that does not
 * navigate: a link the reader clicks is queued, and a redirect sent before it
 * lands would land on top of it. The redirect also waits while any navigation
 * is pending and for the target's route chunks, is dropped once the reader has
 * left `from`, and commits at once rather than in a transition. Coming back to
 * `from` starts a new landing.
 *
 * `isCancelled` is true while the reader is still on `from` and a press has
 * cancelled the landing, so the route can offer a way on instead of an empty
 * screen. A press after the redirect was sent does not count.
 */
export function useLandingRedirect(from: string, href: Href | null): { isCancelled: boolean } {
    const { pathname } = useUrl()
    const isNavigating = useIsNavigating()
    const isLoaded = useRoutePrefetch(href ? pathOf(href) : null)
    const isHere = pathname === from
    const baseline = useRef<number | null>(null)
    const isSent = useRef(false)
    if (!isHere) {
        baseline.current = null
        isSent.current = false
    } else if (baseline.current === null) {
        const inherited = handoff?.path === from ? handoff.presses : null
        if (inherited !== null) handoff = null
        baseline.current = inherited ?? readerPresses()
    }
    const presses = readerPresses()
    const isCancelled =
        isHere && !isSent.current && baseline.current !== null && presses !== baseline.current
    // Presses matter only while a landing is still open: one more press can
    // cancel it. Once it was sent or cancelled, or the reader left, a press
    // must not render the route again (it stays mounted, frozen, after it is
    // left, and presses happen everywhere).
    const isWatching = useRef(false)
    isWatching.current = isHere && !isSent.current && baseline.current !== null && !isCancelled
    usePressesWhile(isWatching)
    const canLand = isHere && !isNavigating && isLoaded
    // An object href is a new object on every render; the key keeps one
    // landing to one replace.
    const latest = useRef(href)
    latest.current = href
    const key = href ? JSON.stringify(href) : null
    useEffect(() => {
        const target = latest.current
        const start = baseline.current
        if (!key || !target || !canLand || start === null) return
        if (readerPresses() !== start) return
        handoff = { path: pathOf(target), presses: start }
        isSent.current = true
        isWatching.current = false
        // Out of React's transitions: a replace held in a suspended transition
        // landed after a link the reader clicked later, on top of it.
        router.replace(target, { inTransition: false })
    }, [key, canLand])
    return { isCancelled }
}

// Renders again on a press only while `isWatching` is set, read at the press.
function usePressesWhile(isWatching: { current: boolean }) {
    const subscribe = useCallback(
        (onChange: () => void) =>
            subscribeReaderPresses(() => {
                if (isWatching.current) onChange()
            }),
        [isWatching]
    )
    useSyncExternalStore(subscribe, readerPresses, readerPresses)
}
