import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { isLandingSettled, LANDING_WAIT_MS } from '@tinycld/core/client/internal/lib/landing-wait'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import type { Href } from 'one'

function useIsSettled(appCount: number): boolean {
    const { isReady, isError } = useSavedPackageOrder()
    const connection = useConnectionStateStore(s => s.state)
    const isLate = useIsAfter(LANDING_WAIT_MS)
    return isLandingSettled({
        appCount,
        isOrderReady: isReady,
        isOrderError: isError,
        connection,
        isLate,
    })
}

/** The start of the app at `from`: it opens the first package, or the settings when no package has a page. */
export function Landing({ from }: { from: string }) {
    const packages = useSortedPackages()
    const isSettled = useIsSettled(packages.length)
    const [first] = packages
    const target = first ? (first.href as Href) : appHref('settings')
    // It sends the user on one time. An order that arrives later changes the rail, and the user stays on that page.
    useLandingRedirect(from, isSettled ? target : null)
    // Also after that: without a connection, the page can take long to come
    return <LoadingState />
}
