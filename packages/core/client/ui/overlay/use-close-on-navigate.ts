import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useIsAbandoned } from '@tinycld/core/client/ui/overlay/covered'
import { useEffect, useRef, useState } from 'react'

/**
 * Closes an open overlay when the user goes to a different path. On native a
 * page stays mounted below the next one, and the host that draws its overlay is
 * above all pages. An overlay of a layout has the same on web. Dialog, Sheet,
 * Drawer and Popover use this hook, so each of them has it.
 *
 * It asks the owner through `onClose`. The owner can refuse and keep `isOpen`
 * true, as a form does while it saves. So the answer is true from the
 * navigation until the owner closes: the overlay is abandoned, and it must hide,
 * also when the user comes back. Each new render of the overlay asks the owner
 * again, because the end of a save renders the owner. A refusal must change
 * nothing: a new state in it renders the owner, which gives the next question.
 *
 * An overlay in an abandoned one is abandoned from its start, for example a
 * dialog that the late answer of a save opens.
 *
 * `onClose` runs one commit after the change of the path. A path that itself
 * closes the overlay (the open state is in the path) has done it by then, so
 * the owner is not asked.
 *
 * The path at the open is the one to compare with. It is read from the
 * committed URL, not from the one of the render: an overlay that mounts open as
 * part of a navigation first renders while `useUrl` still answers the page
 * that the user leaves.
 */
export function useCloseOnNavigate(
    isOpen: boolean | undefined,
    onClose?: () => void,
    closesOnNavigate = true
): boolean {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    const isInAbandoned = useIsAbandoned()
    const [hasLeft, setHasLeft] = useState(false)
    // Null while the overlay is closed, so that the next open takes a new path
    const openedAtRef = useRef<string | null>(null)

    useEffect(() => {
        if (!isOpen) {
            openedAtRef.current = null
            setHasLeft(false)
            return
        }
        if (openedAtRef.current === null || !closesOnNavigate) {
            openedAtRef.current = readCommittedUrl()?.pathname ?? pathname
            return
        }
        if (pathname !== openedAtRef.current) setHasLeft(true)
    }, [isOpen, pathname, readCommittedUrl, closesOnNavigate])

    const isAbandoned = isOpen === true && (hasLeft || isInAbandoned)
    // No dependencies: `onClose` can stay the same function and give another answer
    useEffect(() => {
        if (isAbandoned) onClose?.()
    })
    return isAbandoned
}
