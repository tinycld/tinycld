import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { openPage } from '@tinycld/core/client/lib/open-page'

/**
 * After a switch of the server: the app of the new server starts at its first page. A web page does nothing, because
 * the browser is on its way to the page of the other server.
 */
export function openCurrentServer(): void {
    if (canSwitchInPlace()) openPage('/', { action: 'replace' })
}
