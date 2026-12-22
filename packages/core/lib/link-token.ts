import { tokenFromLocation } from '@ferrobase/client/auth'
import { pageOrigin } from '@tinycld/core/lib/page-origin'

/** The pages that a link with a token opens. The templates of the links on the server have the same paths. */
const LINK_PAGES = ['/a/accept-invite', '/a/reset-password', '/a/setup'] as const

type LinkPage = (typeof LINK_PAGES)[number]

// Only in memory, never in a store of the browser: who has the token has the account
let kept: { page: LinkPage; token: string } | null = null

const linkIn = ({ pathname, hash }: { pathname: string; hash: string }) => {
    const page = LINK_PAGES.find(path => path === pathname.replace(/\/$/, ''))
    const token = tokenFromLocation(hash)
    return page === undefined || token === null ? null : { page, token }
}

/**
 * Takes the token of an invite, a reset or a setup link out of the address bar, where the history and a copied address
 * would keep it. The root layout calls it at module scope, before One reads the address.
 */
export function acceptLinkToken(): void {
    if (pageOrigin() === null) return
    const { location, history } = globalThis
    kept = linkIn(location)
    if (kept !== null) history.replaceState(history.state, '', location.pathname + location.search)
    // A second link in the same tab changes only the part after `#`, and then no page loads
    addEventListener('hashchange', () => {
        if (linkIn(location) !== null) location.reload()
    })
}

/** The token of the link that opened `page`, or null. A reload of the page forgets it. */
export const linkToken = (page: LinkPage): string | null =>
    kept?.page === page ? kept.token : null

/** The server took the token, which works one time only. */
export function forgetLinkToken(): void {
    kept = null
}
