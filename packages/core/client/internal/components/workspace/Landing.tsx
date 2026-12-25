import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useAreAppsKnown, useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    type AccessState,
    retryMissingAccess,
    useAccessFacts,
} from '@tinycld/core/client/internal/lib/pkg-access'
import { useShouldOpenSetup } from '@tinycld/core/client/internal/lib/setup/use-should-open-setup'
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

/** Where the start page sends the user, and null until that is known. */
function useStartTarget(accessState: AccessState): Href | null {
    const apps = useOpenApps()
    const isSettled = useIsSettled(apps.length)
    const prompt = useTermsPrompt()
    const shouldSetUp = useShouldOpenSetup()
    // Before the terms: a step of the setup asks for them
    if (shouldSetUp) return appHref('setup/next')
    // With no limit of time: a slow or failed read must not send the user to the settings in place of an app
    if (accessState !== 'ready') return null
    if (shouldSetUp === undefined || !isSettled || !prompt.isReady) return null
    const [first] = apps
    return prompt.href ?? (first ? (first.href as Href) : appHref('settings'))
}

/**
 * The start of the app at `from`: it opens the first app that shows, or the settings when there is none. An owner
 * whose setup has no end goes to its next step, and an owner who must decide on the terms of an app goes to them.
 */
export function Landing({ from }: { from: string }) {
    // It sends the user on one time. An order that arrives later changes the rail, and the user stays on that page.
    const { state } = useAccessFacts()
    useLandingRedirect(from, useStartTarget(state))
    return <Waiting accessState={state} />
}

function Waiting({ accessState }: { accessState: AccessState }) {
    // Also after the access: without a connection, the page can take long to come
    if (accessState === 'ready') return <LoadingState />
    return (
        <LoadingOrFailure
            testID="landing-failure"
            what="page"
            isError={accessState === 'failed'}
            onRetry={retryMissingAccess}
        />
    )
}
