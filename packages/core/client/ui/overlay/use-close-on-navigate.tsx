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
 * comes back. Each new render of the overlay asks the owner again, because the
 * end of a save renders the owner.
 *
 * Two other overlays are abandoned from their start, for example one that the
 * late answer of a save opens: one in an abandoned overlay, and one of a page
 * that does not have the focus. A place outside of all pages, as the root
 * layout, always has it.
 *
 * With `closesOnNavigate` false, the overlay is abandoned only with the one
 * around it, and nothing asks its owner.
 *
 * Call it above the choice between a sheet and another surface, or a turn of
 * the phone forgets that the user left. Render `watcher` in a fixed place,
 * outside of the portal. It is there only while the overlay is open: each row
 * of a list can have a menu, and a closed one must not read the address.
 */
export function useCloseOnNavigate(
    isOpenProp: boolean | undefined,
    onClose?: () => void,
    closesOnNavigate = true
): { isAbandoned: boolean; watcher: ReactNode } {
    const isOpen = isOpenProp === true
    const isInAbandoned = useIsAbandoned()
    const [session, setSession] = useState({ isOpen: false, hasLeft: false })
    // In the render, so that an overlay of a left page does not show for one frame
    if (session.isOpen !== isOpen) {
        const isOfLeftPage = isOpen && closesOnNavigate && use(IsFocusedContext) === false
        setSession({ isOpen, hasLeft: isOfLeftPage })
    }
    const leave = useCallback(() => setSession({ isOpen: true, hasLeft: true }), [])

    const isAbandoned = isOpen && (session.hasLeft || isInAbandoned)
    useAskToClose(isAbandoned && closesOnNavigate, onClose)

    const isWatching = isOpen && closesOnNavigate && !session.hasLeft
    return { isAbandoned, watcher: isWatching ? <PathWatcher onLeave={leave} /> : null }
}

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
 * `onLeave` renders the overlay again, and only then the owner is asked. A path
 * that itself closes the overlay (the open state is in the path) has done it by
 * then, so its owner is not asked.
 */
function PathWatcher({ onLeave }: { onLeave: () => void }) {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    const openedAt = useRef<string | null>(null)
    useEffect(() => {
        const path = landingPathOf(readCommittedUrl()?.pathname ?? pathname)
        const isOwn = openedAt.current === null || isLandingStep(openedAt.current, path)
        if (isOwn) openedAt.current = path
        else if (path !== openedAt.current) onLeave()
    }, [pathname, readCommittedUrl, onLeave])
    return null
}

// Fewer than the 50 nested updates at which React throws
const MAX_QUESTIONS = 20
const PAUSE_MS = 500

/**
 * Asks after each render while `isAsking`. A refusal that sets a new state renders the owner, which gives the next
 * question, with no end. After `MAX_QUESTIONS` it asks only when the owner did not render for `PAUSE_MS`: this ends the
 * loop, and an owner that showed the progress of a long save still gets the question after its last render.
 *
 * A new `onClose` does not start the count again: most owners give a new function at each render, also in such a loop.
 */
function useAskToClose(isAsking: boolean, onClose?: () => void) {
    const asked = useRef({ count: 0, afterPause: 0 })
    // No dependencies: `onClose` can stay the same function and give another answer
    useEffect(() => {
        const questions = asked.current
        if (!isAsking) {
            questions.count = 0
            questions.afterPause = 0
            return
        }
        if (questions.count < MAX_QUESTIONS) {
            questions.count += 1
            onClose?.()
            return
        }
        const pause = setTimeout(() => {
            questions.afterPause += 1
            // Not at the first one, which most often comes after the end of a long save. A save that renders its owner
            // slowly gets here too, so it is no error.
            if (questions.afterPause === 2) {
                log.warn(
                    'core.overlay.navigate',
                    'the user left an overlay, and its owner still refuses to close it: a long save, or an `onClose` that sets a state when it refuses',
                    { questions: questions.count + questions.afterPause }
                )
            }
            onClose?.()
        }, PAUSE_MS)
        return () => clearTimeout(pause)
    })
}
