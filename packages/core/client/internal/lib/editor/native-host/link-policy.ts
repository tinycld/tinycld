/** `stay`: the page itself. `open`: outside the app. `refuse`: nothing happens. */
export type Navigation = 'stay' | 'open' | 'refuse'

const PAGE = 'about:blank'
// A scheme of another app can start an action there with no question to the user
const OPENED = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/**
 * What an address does in the page of an editor. No address may take the place of the page: the text would be gone. The
 * page stops each press on a link itself, because on Android the web view does not wait long for this answer.
 */
export function navigationOf(url: string): Navigation {
    if (url === PAGE) return 'stay'
    try {
        return OPENED.has(new URL(url).protocol) ? 'open' : 'refuse'
    } catch {
        return 'refuse'
    }
}
