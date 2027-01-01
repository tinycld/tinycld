import { FrameErrorBoundary } from '@tinycld/core/client/internal/components/FrameErrorBoundary'
import { SignedInFrame } from '@tinycld/core/client/internal/components/pages/SignedInFrame'
import { isPublicPath, isSetupStepPath } from '@tinycld/core/client/lib/org-routes'
import { urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { Navigator, Slot } from 'one'

/** The root navigator of the web: one page, and the browser has the history. */
export function RootPages() {
    return (
        <Navigator>
            <FrameErrorBoundary>
                <Page />
            </FrameErrorBoundary>
        </Navigator>
    )
}

/**
 * The page of the address. The gate, the records and the frame are here and not in `a/(app)/_layout.tsx`, because the
 * setup and the Not found page are outside that directory and need them too.
 */
function Page() {
    // The state that `Slot` draws, and not `useUrl`: that one changes after the page, so the page of a "back" would show
    // one time outside the gate, where the hooks for records throw
    const { state } = Navigator.useContext()
    const { pathname } = urlFromState(state)
    if (isPublicPath(pathname)) return <Slot />
    return (
        <SignedInFrame isSetupStep={isSetupStepPath(pathname)}>
            <Slot />
        </SignedInFrame>
    )
}
