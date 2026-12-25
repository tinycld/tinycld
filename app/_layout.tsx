import '../global.css'
import '@tinycld/core/shared/internal/lib/zod-config'
import { ConnectionIndicator } from '@tinycld/core/client/internal/components/ConnectionIndicator'
import { CoreShortcuts } from '@tinycld/core/client/internal/components/CoreShortcuts'
import { LateLink } from '@tinycld/core/client/internal/components/connect/LateLink'
import { FrameErrorBoundary } from '@tinycld/core/client/internal/components/FrameErrorBoundary'
import { NotificationTaps } from '@tinycld/core/client/internal/components/notifications/NotificationTaps'
import { OverlayErrorNotice } from '@tinycld/core/client/internal/components/OverlayErrorNotice'
import { PageFocus } from '@tinycld/core/client/internal/components/PageFocus'
import { Providers } from '@tinycld/core/client/internal/components/Providers'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { SetupLayout } from '@tinycld/core/client/internal/components/setup/SetupLayout'
import { ThemeSync } from '@tinycld/core/client/internal/components/ThemeSync'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { AuthGate } from '@tinycld/core/client/internal/components/workspace/AuthGate'
import { FrameLayer } from '@tinycld/core/client/internal/components/workspace/FrameLayer'
import { WorkspaceLayout } from '@tinycld/core/client/internal/components/workspace/WorkspaceLayout'
import { FilePickerSheetHost } from '@tinycld/core/client/internal/file-viewer/FilePickerSheetHost'
import { acceptLinkToken } from '@tinycld/core/client/internal/lib/accept-link-token'
import { tellEndedSessions } from '@tinycld/core/client/internal/lib/ended-session-notice'
import { startErrorReports } from '@tinycld/core/client/internal/lib/error-reports'
import { acceptServerHandoff } from '@tinycld/core/client/internal/lib/server-handoff'
import { DataProvider } from '@tinycld/core/client/lib/data-context'
import { isPublicPath, isSetupStepPath } from '@tinycld/core/client/lib/org-routes'
import { ShortcutHelp } from '@tinycld/core/client/lib/shortcuts'
import { urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { Navigator, Slot } from 'one'

// Here and not in an effect: One reads the address after this module loads, and would write these parts back
acceptServerHandoff()
acceptLinkToken()
// Here, so that an error of the first render is reported too
startErrorReports()
tellEndedSessions()

export default function Layout() {
    return (
        <html lang="en-US">
            {/* React removes the `meta` elements of the served page when it draws the document. One takes these elements
                apart, and native uses only what is in `body`. */}
            <head>
                <meta charSet="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
            </head>
            <body>
                <App />
            </body>
        </html>
    )
}

function App() {
    return (
        <Providers>
            {/* Always there, also while the sign-in or an error shows: it holds the address, so the page of a link opens
                after them with all its params */}
            <FrameLayer>
                <Navigator>
                    <FrameErrorBoundary>
                        <Page />
                    </FrameErrorBoundary>
                </Navigator>
            </FrameLayer>
            {/* In no boundary: when it unmounts, the app takes that as the end of the root and reads its links again */}
            <LateLink />
            <NotificationTaps />
            <PageFocus />
            <RootErrorBoundary view={OverlayErrorNotice}>
                <ToastRenderer />
                <FilePickerSheetHost />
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
    const Frame = isSetupStepPath(pathname) ? SetupLayout : WorkspaceLayout
    return (
        <AuthGate>
            <DataProvider>
                <ThemeSync />
                <Frame>
                    <Slot />
                </Frame>
            </DataProvider>
        </AuthGate>
    )
}
