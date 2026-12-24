import { IsFocusedContext } from '@react-navigation/native'
import { isLandingStep, landingPathOf } from '@tinycld/core/client/internal/lib/landing-step'
import { log } from '@tinycld/core/client/lib/logger'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useIsAbandoned } from '@tinycld/core/client/ui/overlay/covered'
import {
    type ReactNode,
    startTransition,
    use,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react'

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
    useAskToClose(isAbandoned && closesOnNavigate, isOpen && !isAbandoned, onClose)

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

const MAX_REFUSALS = 3
// Short: an open in this time is lost, because the owner still has `isOpen` true
const PAUSE_MS = 100

/**
 * Asks when `isAsking` starts, and again after a render of the owner, because only a render can change the answer: also
 * the same `onClose` can then give another one.
 *
 * A render that the question itself caused gives no new question without end. React does not say what caused a render,
 * so each question also sets `answered` in a transition, which React commits after all other updates of the question. A
 * render before that commit is a part of the answer. It can also be the end of a save that came at the same moment, so
 * the owner gets the question again, and stays open only after `MAX_REFUSALS` such answers one after the other. Its next
 * render starts again.
 *
 * Only the first question after the user saw the overlay is in the commit. Each later one waits for a pause with no
 * render, so an owner that opens its overlay again at each close, or refuses with a late update, cannot stop the page.
 */
function useAskToClose(isAsking: boolean, isShown: boolean, onClose?: () => void) {
    const [answered, setAnswered] = useState(0)
    const questions = useRef({
        asked: 0,
        answered: 0,
        isFirst: true,
        didRender: false,
        refusals: 0,
    })
    // No dependencies: it must see each render
    useEffect(() => {
        const state = questions.current
        if (isShown) state.isFirst = true
        if (answered !== state.asked) {
            state.didRender = true
            return
        }
        if (answered !== state.answered) {
            state.answered = answered
            if (!state.didRender) return
            state.didRender = false
            state.refusals += 1
        } else state.refusals = 0
        if (!isAsking) return
        if (state.refusals === MAX_REFUSALS) {
            log.warn(
                'core.overlay.navigate',
                'the user left an overlay, and its owner does not close it: its `onClose` renders the owner and leaves the overlay open'
            )
            return
        }

        const ask = () => {
            state.asked += 1
            const question = state.asked
            // Before `onClose`, which can throw
            startTransition(() => setAnswered(question))
            onClose?.()
        }
        if (state.isFirst) {
            state.isFirst = false
            ask()
            return
        }
        const pause = setTimeout(ask, PAUSE_MS)
        return () => clearTimeout(pause)
    })
}
