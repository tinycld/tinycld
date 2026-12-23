import { useUrl } from '@tinycld/core/client/lib/use-url'
import { type Href, router } from 'one'
import { useEffect } from 'react'

/**
 * Sends the user on from a landing page (`from`, such as the start page of a package) to `href`, when the caller knows
 * where. Give null until then. A user who already went to another page stays there.
 */
export function useLandingRedirect(from: string, href: Href | null): void {
    const { pathname } = useUrl()
    // An object is a new one on each render, and the effect must run one time for one target
    const target = href === null ? null : JSON.stringify(href)
    useEffect(() => {
        if (target !== null && pathname === from) router.replace(JSON.parse(target) as Href)
    }, [target, pathname, from])
}
