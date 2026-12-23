/** `stay`: the page itself. `open`: outside the app. `refuse`: nothing happens. */
export type Navigation = 'stay' | 'open' | 'refuse'

const PAGE = 'about:blank'
// A scheme of another app can start an action there with no question to the user
const OPENED = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/**
 * What an address does in the page of an editor. No address may take the place of the page: the text would be gone.
 *
 * On Android this answer is not sufficient: the web view waits 250 ms for it, and then loads the address. So a page must
 * stop each press on a link itself. The page of core does it. The page of a feature must do it too.
 */
export function navigationOf(url: string): Navigation {
    if (url === PAGE) return 'stay'
    try {
        return OPENED.has(new URL(url).protocol) ? 'open' : 'refuse'
    } catch {
        return 'refuse'
    }
}
