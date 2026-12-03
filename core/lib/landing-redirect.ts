import { type Href, router, unstable_useIsNavigating as useIsNavigating } from 'expo-router'
import { useEffect, useRef } from 'react'
import { useRoutePrefetch } from './route-prefetch'
import { useUrl } from './use-url'

function pathOf(href: Href): string {
    const path = typeof href === 'string' ? href : href.pathname
    return path.split(/[?#]/)[0]
}

/**
 * Send the reader on from a landing route (`from`, such as the bare `/a/boards`)
 * to `href`, once the caller knows where; pass null until then.
 *
 * Every landing redirect goes through here, so that a navigation the reader
 * starts first wins. A link the reader clicks is queued, and the URL changes
 * only when it lands; a redirect sent in that window landed on top of it. So
 * the redirect waits while any navigation is pending, and is dropped once the
 * reader has left `from`. It also waits for the target's route chunks: a
 * navigation to a route that is still loading suspends, and a link clicked
 * meanwhile would land under it.
 */
export function useLandingRedirect(from: string, href: Href | null): void {
    const { pathname } = useUrl()
    const isNavigating = useIsNavigating()
    const isLoaded = useRoutePrefetch(href ? pathOf(href) : null)
    const canLand = pathname === from && !isNavigating && isLoaded
    // An object href is a new object on every render; the key keeps one
    // landing to one replace.
    const latest = useRef(href)
    latest.current = href
    const key = href ? JSON.stringify(href) : null
    useEffect(() => {
        const target = latest.current
        if (key && target && canLand) router.replace(target)
    }, [key, canLand])
}
