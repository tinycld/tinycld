import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import type { Href } from 'one'

/** The start of the app at `from`: it opens the first package, or the settings when no package has a page. */
export function Landing({ from }: { from: string }) {
    const [first] = useSortedPackages()
    useLandingRedirect(from, first ? (first.href as Href) : appHref('settings'))
    return null
}
