import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'

/**
 * When a signed-in page gives way to the sign-in form, puts the path alone in the place of the address. The query and the
 * `#` part can hold what the user typed, and the next person at this browser must not find it. A sign-out, an end of the
 * session by the server and a sign-out in another tab all come here.
 *
 * `openPage` and not `history.replaceState`: the route must lose the params too, or its screen writes them back. A load
 * with no session has shown no signed-in page, so a link keeps its address. Native has no address bar.
 */
export function usePathOnlyAtSignOut(isSignedIn: boolean, isSignInForm: boolean): void {
    const wasSignedIn = useRef(false)
    useEffect(() => {
        if (isSignedIn) wasSignedIn.current = true
        if (!wasSignedIn.current || !isSignInForm) return
        wasSignedIn.current = false
        if (Platform.OS === 'web') openPage(location.pathname as Href, { action: 'replace' })
    }, [isSignedIn, isSignInForm])
}
