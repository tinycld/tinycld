import { useLateLink } from '@tinycld/core/client/internal/lib/use-late-link'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Href, useNavigationContainerRef, usePathname } from 'one'

// One function for all renders: it is a dependency of an effect
const replace = (page: Href) => openPage(page, { action: 'replace' })

/** For the root layout. On web no link is late, so it does nothing there. */
export function LateLink() {
    const container = useNavigationContainerRef()
    const pathname = usePathname()
    useLateLink({ container, pathname, replace })
    return null
}
