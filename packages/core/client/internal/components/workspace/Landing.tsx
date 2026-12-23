import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import {
    selectIsOffline,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import type { Href } from 'one'

/** True when `useSortedPackages` gives its final order, or when a wait for the order of the user has no use. */
function useIsOrderSettled(count: number): boolean {
    const { isReady, isError } = useSavedPackageOrder()
    const isOffline = useConnectivityStore(selectIsOffline)
    return count < 2 || isReady || isError || isOffline
}

/** The start of the app at `from`: it opens the first package, or the settings when no package has a page. */
export function Landing({ from }: { from: string }) {
    const packages = useSortedPackages()
    const isSettled = useIsOrderSettled(packages.length)
    const [first] = packages
    const target = first ? (first.href as Href) : appHref('settings')
    // The user goes there one time, so the first package must be the one of the user
    useLandingRedirect(from, isSettled ? target : null)
    return null
}
