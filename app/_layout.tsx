import '../global.css'
import '@tinycld/core/shared/internal/lib/zod-config'
import { ConnectionIndicator } from '@tinycld/core/components/ConnectionIndicator'
import { CoreShortcuts } from '@tinycld/core/components/CoreShortcuts'
import { LateLink } from '@tinycld/core/components/connect/LateLink'
import { FrameErrorBoundary } from '@tinycld/core/components/FrameErrorBoundary'
import { OverlayErrorNotice } from '@tinycld/core/components/OverlayErrorNotice'
import { Providers } from '@tinycld/core/components/Providers'
import { RootErrorBoundary } from '@tinycld/core/components/RootErrorBoundary'
import { ThemeSync } from '@tinycld/core/components/ThemeSync'
import { ToastRenderer } from '@tinycld/core/components/Toast'
import { AuthGate } from '@tinycld/core/components/workspace/AuthGate'
import { WorkspaceLayout } from '@tinycld/core/components/workspace/WorkspaceLayout'
import { acceptLinkToken } from '@tinycld/core/lib/accept-link-token'
import { DataProvider } from '@tinycld/core/lib/data-context'
import { startErrorReports } from '@tinycld/core/lib/error-reports'
import { isPublicPath } from '@tinycld/core/lib/org-routes'
import { acceptServerHandoff } from '@tinycld/core/lib/server-handoff'
import { ShortcutHelp } from '@tinycld/core/lib/shortcuts'
import { urlFromState } from '@tinycld/core/lib/url-from-state'
import { Navigator, Slot } from 'one'

// Here and not in an effect: One reads the address after this module loads, and would write these parts back
acceptServerHandoff()
acceptLinkToken()
// Here, so that an error of the first render is reported too
startErrorReports()

export default function Layout() {
    return (
        <Providers>
            {/* Always there, also while the sign-in or an error shows: it holds the address, so the page of a link opens
                after them with all its params */}
            <Navigator>
                <FrameErrorBoundary>
                    <Page />
                </FrameErrorBoundary>
            </Navigator>
            {/* In no boundary: when it unmounts, the app takes that as the end of the root and reads its links again */}
            <LateLink />
            <RootErrorBoundary view={OverlayErrorNotice}>
                <ToastRenderer />
                <ConnectionIndicator />
                <ShortcutHelp />
                <CoreShortcuts />
            </RootErrorBoundary>
        </Providers>
    )
}

/**
 * The page of the address. The gate, the records and the frame are here and not in `a/(app)/_layout.tsx`, because the
 * pages of the packages and the Not found page are outside that directory and need them too.
 */
function Page() {
    // The state that `Slot` draws, and not `useUrl`: that one changes after the page, so the page of a "back" would show
    // one time outside the gate, where the hooks for records throw
    const { state } = Navigator.useContext()
    const { pathname } = urlFromState(state)
    if (isPublicPath(pathname)) return <Slot />
    return (
        <AuthGate>
            <DataProvider>
                <ThemeSync />
                <WorkspaceLayout>
                    <Slot />
                </WorkspaceLayout>
            </DataProvider>
        </AuthGate>
    )
}
