import { normalizeLegacyAppPath } from './org-routes'

/**
 * Where a notification opens: its stored or pushed `url`, with a legacy app
 * path moved under the app prefix. A row or push sent before the app routes
 * moved under /a keeps its old URL; this is what lets it still open the
 * screen. Null when there is nothing to open.
 *
 * Used by the bell (NotificationDrawer) and the native push handler. The web
 * push service worker (public/sw.js) carries its own copy of the normalizer.
 */
export function notificationHref(url: unknown): string | null {
    if (typeof url !== 'string' || url === '') return null
    return normalizeLegacyAppPath(url)
}
