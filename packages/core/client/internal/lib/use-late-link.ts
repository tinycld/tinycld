import {
    endRoot,
    type LinkPage,
    letOneOpenLinks,
    settleLateLink,
    useLateLinkPage,
} from '@tinycld/core/client/internal/lib/link-token'
import { useCallback, useEffect, useSyncExternalStore } from 'react'

interface LateLinkNavigation {
    container: {
        isReady: () => boolean
        addListener: (type: 'ready', listener: () => void) => () => void
    }
    pathname: string
    replace: (page: LinkPage) => void
}

/**
 * Opens the page of a link that came before One could navigate. It tries again when another page opens first, until the
 * page of the link is there one time.
 */
export function useLateLink({ container, pathname, replace }: LateLinkNavigation): void {
    const page = useLateLinkPage()
    const onReady = useCallback(
        (listener: () => void) => container.addListener('ready', listener),
        [container]
    )
    const isReady = useSyncExternalStore(onReady, container.isReady, () => false)

    useEffect(() => (isReady ? letOneOpenLinks() : undefined), [isReady])

    useEffect(() => endRoot, [])

    useEffect(() => {
        if (!isReady || page === null) return
        if (page === pathname) settleLateLink()
        else replace(page)
    }, [isReady, pathname, page, replace])
}
