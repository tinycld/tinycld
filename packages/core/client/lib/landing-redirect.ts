import { forgetLandingStep, noteLandingStep } from '@tinycld/core/client/internal/lib/landing-step'
import { type NavState, urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { type Href, Link, router, routerStore } from 'one'
import { useEffect } from 'react'

/** The path of an address, in the form of `useUrl`. */
const pathOf = (address: string) => decodeURIComponent(address.split(/[?#]/)[0])

/**
 * Sends the user on from a landing page (`from`, such as the start page of a package) to `href`, when the caller knows
 * where. Give null until then. A user who already went to another page stays there, also when they went while the file
 * of the next page was on its way. An overlay that is open, such as the user menu, stays open.
 */
export function useLandingRedirect(from: string, href: Href | null): void {
    const { pathname } = useUrl()
    // An object is a new one on each render, and the effect must run one time for one target
    const target = href === null ? null : JSON.stringify(href)
    useEffect(() => {
        if (pathname !== from) return
        forgetLandingStep(from)
        if (target === null) return
        return sendOn(from, JSON.parse(target) as Href)
    }, [target, pathname, from])
}

/**
 * `router.replace` waits for the file of the page and then moves the user, also one who went to another page in that
 * time. So the file comes first here, and the move after it has no wait. It gives the function that stops the move.
 */
function sendOn(from: string, href: Href): () => void {
    const address = Link.resolveHref(href)
    let hasLeft = false
    // The router tells it at the start of a move. The page and `useUrl` change later
    const unsubscribe = router.subscribe(state => {
        if (urlFromState(state as NavState).pathname !== from) hasLeft = true
    })
    const move = () => {
        if (hasLeft) return
        noteLandingStep(from, pathOf(address))
        router.replace(href)
    }
    // Native has all pages, and gives no promise
    const loading = routerStore.preloadRoute(address)
    if (loading === undefined) move()
    else void loading.then(move)
    return () => {
        hasLeft = true
        unsubscribe()
    }
}
