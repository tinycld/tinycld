import { forgetStartLink } from '@tinycld/core/client/internal/lib/accept-link-token'
import {
    forgetRouteParams,
    useAtSignOut,
} from '@tinycld/core/client/internal/lib/forget-route-params'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href, useNavigationContainerRef } from 'one'
import { Platform } from 'react-native'

type Container = ReturnType<typeof useNavigationContainerRef>

function forget(container: Container): void {
    // `openPage` and not `history.replaceState`: the route must lose the params too, or its screen writes them back
    if (Platform.OS === 'web') {
        openPage(location.pathname as Href, { action: 'replace' })
        return
    }
    forgetRouteParams(container)
    forgetStartLink()
}

/**
 * When a signed-in page gives way to the sign-in form, keeps the path and takes the query and the `#` part away. They
 * can hold what the user typed, and the next person at this browser or phone must not find it. A sign-out, an end of the
 * session by the server, a sign-out in another tab and a switch to a server with no session all come here. A load with
 * no session has shown no signed-in page, so a link keeps its address.
 */
export function usePathOnlyAtSignOut(
    container: Container,
    isSignedIn: boolean,
    isSignInForm: boolean
): void {
    useAtSignOut(isSignedIn, isSignInForm, () => forget(container))
}
