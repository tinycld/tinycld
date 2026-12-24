import { IsFocusedContext } from '@react-navigation/native'
import { isLandingStep, landingPathOf } from '@tinycld/core/client/internal/lib/landing-step'
import { log } from '@tinycld/core/client/lib/logger'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useIsAbandoned } from '@tinycld/core/client/ui/overlay/covered'
import { type ReactNode, use, useCallback, useEffect, useRef, useState } from 'react'

/**
 * Closes an open overlay when the user goes to a different path. On native a
 * page stays mounted below the next one, and the host that draws its overlay is
 * above all pages. An overlay of a layout has the same on web. Dialog, Sheet,
 * Drawer and Popover use this hook, so each of them has it.
 *
 * It asks the owner through `onClose`. The owner can refuse and keep `isOpen`
 * true, as a form does while it saves. So `isAbandoned` is true from the
 * navigation until the owner closes: the overlay must hide, also when the user
 * comes back. A later render of the owner asks it again, because the end of a
 * save renders the owner.
 *
 * Two other overlays are abandoned from their start, for example one that the
 * late answer of a save opens: one in an abandoned overlay, and one of a page
 * that does not have the focus. A place outside of all pages, as the root
 * layout, always has it.
 *
 * With `closesOnNavigate` false, the overlay is abandoned only with the one
 * around it, and nothing asks its owner.
 *
 * With `keepsDraft`, the overlay is abandoned only while the user is on another
 * page. Nothing asks its owner, and it shows again on the way back.
 *
 * Call it above the choice between a sheet and another surface, so that both
 * forms have one state. An open overlay keeps its form, also when the phone
 * turns. Render `watcher` in a fixed place, outside of the portal. It is there
 * only while the overlay is open: each row of a list can have a menu, and a
 * closed one must not read the address.
 */
export function useCloseOnNavigate(
    isOpenProp: boolean | undefined,
    onClose?: () => void,
    closesOnNavigate = true,
    keepsDraft = false
): { isAbandoned: boolean; watcher: ReactNode } {
    const isOpen = isOpenProp === true
    const isInAbandoned = useIsAbandoned()
    const [session, setSession] = useState<{ isOpen: boolean; place: Place }>({
        isOpen: false,
        place: 'here',
    })
    // In the render, so that an overlay of a left page does not show for one frame
    if (session.isOpen !== isOpen) {
        const isOfLeftPage = isOpen && closesOnNavigate && use(IsFocusedContext) === false
        setSession({ isOpen, place: isOfLeftPage ? 'left' : 'here' })
    } else if (!closesOnNavigate && session.place === 'away') {
        // It shows here now, so this page is its own one when `closesOnNavigate` becomes true again
        setSession({ isOpen, place: 'here' })
    }
    const move = useCallback(
        (place: Place) =>
            setSession(now => (now.place === place ? now : { isOpen: now.isOpen, place })),
        []
    )

    const hasLeft = session.place === 'left'
    const isAway = closesOnNavigate && session.place === 'away'
    const isAbandoned = isOpen && (hasLeft || isAway || isInAbandoned)
    useAskToClose(isAbandoned && closesOnNavigate && !isAway, isOpen && !isAbandoned, onClose)

    const isWatching = isOpen && closesOnNavigate && !hasLeft
    return {
        isAbandoned,
        watcher: isWatching ? <PathWatcher keepsDraft={keepsDraft} onMove={move} /> : null,
    }
}

/** Where the user is for an open overlay: `away` can end, and `left` stays until the owner closes. */
type Place = 'here' | 'away' | 'left'

/**
 * The path at the open is the one to compare with. Each path is read from the
 * committed URL, not from the one of the render: an overlay that mounts open as
 * part of a navigation first renders while `useUrl` still answers the page
 * that the user leaves. And on the way from `/` to `/a/settings`, one render
 * gets `/a`.
 *
 * A landing page that sends the user on (`useLandingRedirect`) is a step of the
 * app: the overlay stays open, and has the new path as its own from then on.
 * For some milliseconds of that step, the container itself has only `/a`. An
 * overlay that opens then has the end of the step as its own path.
 *
 * `onMove` renders the overlay again, and only then the owner is asked. A path
 * that itself closes the overlay (the open state is in the path) has done it by
 * then, so its owner is not asked.
 */
function PathWatcher({
    keepsDraft,
    onMove,
}: {
    keepsDraft: boolean
    onMove: (place: Place) => void
}) {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    // A page further up can have the same path
    const isFocused = use(IsFocusedContext) !== false
    const openedAt = useRef<string | null>(null)
    useEffect(() => {
        const path = landingPathOf(readCommittedUrl()?.pathname ?? pathname)
        if (openedAt.current === null) {
            openedAt.current = path
            return
        }
        // Not the end: a hidden draft must show again when the way back goes on from its landing page
        if (isLandingStep(openedAt.current, path)) openedAt.current = path
        const isSamePath = path === openedAt.current
        if (!keepsDraft) onMove(isSamePath ? 'here' : 'left')
        else onMove(isSamePath && isFocused ? 'here' : 'away')
    }, [pathname, readCommittedUrl, isFocused, keepsDraft, onMove])
    return null
}

const FIRST_PAUSE_MS = 100
const LONGEST_PAUSE_MS = 1600
/** About 25 s of an owner that renders after each question. Most saves are shorter. */
const TOO_MANY_QUESTIONS = 20

/**
 * Asks when `isAsking` starts, and again after a render of the owner, because only a render can change the answer: also
 * the same `onClose` can then give another one.
 *
 * React does not say what caused a render, so a refusal that renders its owner looks like the progress of a save, and
 * gets the next question too. Only the first question is in the commit. Each later one waits for a pause after the last
 * question, which doubles, so no owner can stop the page. The pause does not start again at a render: an owner that
 * renders all the time would get no question. It is short again only when the user sees the overlay, and not at a close:
 * an owner can open its overlay again at each close.
 */
function useAskToClose(isAsking: boolean, isShown: boolean, onClose?: () => void) {
    const questions = useRef({ count: 0, pause: 0, nextAt: 0 })
    // No dependencies: it must see each render
    useEffect(() => {
        const state = questions.current
        if (isShown) {
            state.count = 0
            state.pause = 0
        }
        if (!isAsking) return

        const ask = () => {
            // Before `onClose`, which can throw
            state.count += 1
            state.pause = Math.min(Math.max(state.pause * 2, FIRST_PAUSE_MS), LONGEST_PAUSE_MS)
            state.nextAt = performance.now() + state.pause
            if (state.count === TOO_MANY_QUESTIONS) {
                log.warn(
                    'core.overlay.navigate',
                    `the user left an overlay, and it is still open after ${TOO_MANY_QUESTIONS} questions to its owner: a very long save, or an \`onClose\` that renders the owner and does not close, or an owner that opens it again`
                )
            }
            onClose?.()
        }
        if (state.count === 0) return ask()
        const pause = setTimeout(ask, Math.max(0, state.nextAt - performance.now()))
        return () => clearTimeout(pause)
    })
}
