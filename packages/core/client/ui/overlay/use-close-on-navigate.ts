import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useEffect, useRef } from 'react'

// Close an open drawer when the user navigates to a different route. Drawers
// live at a persistent layout level and hold their open state in a store, so on
// native — where nothing unmounts them — they otherwise linger across
// navigation (the left workspace drawer avoids this only because the org layout
// closes it by hand on every pathname change). A Dialog or Sheet of a page has
// the same problem on native: the page stays mounted below the next one, and the
// host that draws the overlay is above all pages. The shared Drawer, Dialog and
// Sheet wire this in, so every one of them has it.
//
// onClose is read through a ref so a caller passing an inline closure (its
// identity changing each render) doesn't re-arm the effect; the effect depends
// only on the pathname. The route at open is the baseline — onClose fires on a
// genuine change away from it, never on the initial mount — and re-baselines
// each time the drawer reopens.
//
// The baseline is read from the committed URL, not from the render's. A drawer
// that mounts open as part of a navigation (a package opened from another one
// with its details panel showing) first renders while useUrl still answers the
// route being left; taking that as the baseline made the next render, with the
// real route, read as a navigation away and close the drawer at once.
export function useCloseOnNavigate(isOpen: boolean | undefined, onClose?: () => void) {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    const onCloseRef = useRef(onClose)
    onCloseRef.current = onClose
    // The route the drawer was opened on; null while it is shut, so the next
    // open takes a fresh baseline. While open it stays fixed so the first
    // navigation away registers as a change and fires onClose.
    const openedAtRef = useRef<string | null>(null)

    useEffect(() => {
        if (!isOpen) {
            openedAtRef.current = null
            return
        }
        if (openedAtRef.current === null) {
            openedAtRef.current = readCommittedUrl()?.pathname ?? pathname
            return
        }
        if (pathname !== openedAtRef.current) onCloseRef.current?.()
    }, [isOpen, pathname, readCommittedUrl])
}
