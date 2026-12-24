import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useAreAppsKnown, useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { useIsWaitOver } from '@tinycld/core/client/internal/lib/start-wait'
import { useTermsPrompt } from '@tinycld/core/client/internal/lib/terms/use-terms-prompt'
import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'

/**
 * True when the first app is known: the hidden apps and the state of the terms are, and the saved order too when there is
 * something to order. It is also true after the wait of the start.
 */
function useIsSettled(appCount: number): boolean {
    const { isReady, isError } = useSavedPackageOrder()
    const isOrderOver = useIsWaitOver({ isReady, isError })
    return useAreAppsKnown() && (appCount < 2 || isOrderOver)
}

/**
 * The start of the app at `from`: it opens the first app that shows, or the settings when there is none. An owner who must
 * decide on the terms of an app goes to them first.
 */
export function Landing({ from }: { from: string }) {
    const apps = useOpenApps()
    const isSettled = useIsSettled(apps.length)
    const prompt = useTermsPrompt()
    const [first] = apps
    const target = prompt.href ?? (first ? (first.href as Href) : appHref('settings'))
    // It sends the user on one time. An order that arrives later changes the rail, and the user stays on that page.
    useLandingRedirect(from, isSettled && prompt.isReady ? target : null)
    // Also after that: without a connection, the page can take long to come
    return <LoadingState />
}
