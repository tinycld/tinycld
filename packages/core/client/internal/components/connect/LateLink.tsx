import { useLateLink } from '@tinycld/core/client/internal/lib/use-late-link'
import { router, useNavigationContainerRef, usePathname } from 'one'

/** For the root layout. On web no link is late, so it does nothing there. */
export function LateLink() {
    const container = useNavigationContainerRef()
    const pathname = usePathname()
    useLateLink({ container, pathname, replace: router.replace })
    return null
}
