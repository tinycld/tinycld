import { forgetStartLink } from '@tinycld/core/client/internal/lib/accept-link-token'
import {
    forgetRouteParams,
    useAtSignOut,
} from '@tinycld/core/client/internal/lib/forget-route-params'
import { addressOnItsWay } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { isPublicPath } from '@tinycld/core/client/lib/org-routes'
import type { Href, useNavigationContainerRef } from 'one'
import { Platform } from 'react-native'

type Container = ReturnType<typeof useNavigationContainerRef>

// A public page that the app opens at the sign-out, as the page of the servers after a disconnect, has no value of the
// page before. It keeps its own address. A signed-in page does not: the sign-in form takes its place, with its query.
function isPublicPageOnItsWay(): boolean {
    const address = addressOnItsWay()
    if (Platform.OS !== 'web' || address === null) return false
    return isPublicPath(new URL(address, location.origin).pathname)
}

function forget(container: Container, screen: string): void {
    // `openPage` and not `history.replaceState`: the route must lose the params too, or its screen writes them back
    if (Platform.OS === 'web') {
        // The gate itself puts the page of the setup in the place of this one, with no query. A move to the old path
        // here would take its place.
        if (screen !== 'setup' && !isPublicPageOnItsWay()) {
            openPage(location.pathname as Href, { action: 'replace' })
        }
        return
    }
    forgetRouteParams(container)
    forgetStartLink()
}

/**
 * When a signed-in page gives way to the sign-in, keeps the path and takes the query and the `#` part away. They can
 * hold what the user typed, and the next person at this browser or phone must not find it. A sign-out, an end of the
 * session by the server, a sign-out in another tab and a switch to a server with no session all come here. A load with
 * no session has shown no signed-in page, so a link keeps its address.
 */
export function usePathOnlyAtSignOut(container: Container, screen: string | null): void {
    useAtSignOut(screen, left => forget(container, left))
}
