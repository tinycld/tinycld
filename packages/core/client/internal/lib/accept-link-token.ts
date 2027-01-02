import { keepLink, linkIn } from '@tinycld/core/client/internal/lib/link-token'
import { pageOrigin } from '@tinycld/core/client/internal/lib/page-origin'

/**
 * Takes the token of an invite, a reset or a setup link out of the address bar, where the history and a copied address
 * would keep it. The root layout calls it at module scope, before One reads the address. The native file does the same
 * for the links that open the app.
 */
export function acceptLinkToken(): void {
    if (pageOrigin() === null) return
    const { location, history } = globalThis
    const link = linkIn(location)
    keepLink(link)
    if (link !== null) history.replaceState(history.state, '', location.pathname + location.search)
    // A second link in the same tab changes only the part after `#`, and then no page loads
    addEventListener('hashchange', () => {
        if (linkIn(location) !== null) location.reload()
    })
}

/** A browser keeps no start link: the address of the page is what it has. */
export function forgetStartLink(): void {}
