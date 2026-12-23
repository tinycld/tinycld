import { closeLink } from '@tinycld/core/client/internal/lib/close-link'
import { isLastLink, type TokenLink } from '@tinycld/core/client/internal/lib/link-token'
import { openLinkServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { errorToString, logDefect } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useEffect, useRef } from 'react'

export type LinkServerStep =
    /** The link is for the current server. */
    | { step: 'ready' }
    /** The link names another server. `current` is null when the app has none. */
    | {
          step: 'confirm'
          origin: string
          current: string | null
          open: () => void
          cancel: () => void
      }
    | { step: 'opening' }
    | { step: 'failed'; message: string; retry: () => void }
    /** The app does not open the server that the link names. */
    | { step: 'refused'; message: string }

/**
 * The way to the server of a link. Each web page and each other app can open a link, so the app sends nothing to
 * another server and saves nothing before the user agrees: the user could else type a password for a server that they
 * never chose.
 */
export function useLinkServer(link: TokenLink | null, linkNumber: number): LinkServerStep {
    const address = useServerAddress()
    const isMounted = useRef(false)
    useEffect(() => {
        isMounted.current = true
        return () => {
            isMounted.current = false
        }
    }, [])
    const opening = useMutation({
        // The answer can come after the user left the page, or after a second link
        mutationFn: (origin: string) =>
            openLinkServer(origin, () => isMounted.current && isLastLink(linkNumber)),
        // The page shows the message
        onError: error => logDefect('link-server.open', error),
    })
    if (link?.refusal !== undefined) return { step: 'refused', message: link.refusal }
    const origin = link?.server ?? null
    if (origin === null || origin === address) return { step: 'ready' }
    const open = () => opening.mutate(origin)
    if (opening.isPending) return { step: 'opening' }
    if (opening.error) {
        return { step: 'failed', message: errorToString(opening.error), retry: open }
    }
    return { step: 'confirm', origin, current: address, open, cancel: closeLink }
}
