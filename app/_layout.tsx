import '../global.css'
import '@tinycld/core/shared/internal/lib/zod-config'
import { ConnectionIndicator } from '@tinycld/core/client/internal/components/ConnectionIndicator'
import { CoreShortcuts } from '@tinycld/core/client/internal/components/CoreShortcuts'
import { LateLink } from '@tinycld/core/client/internal/components/connect/LateLink'
import { NotificationTaps } from '@tinycld/core/client/internal/components/notifications/NotificationTaps'
import { OverlayErrorNotice } from '@tinycld/core/client/internal/components/OverlayErrorNotice'
import { PageFocus } from '@tinycld/core/client/internal/components/PageFocus'
import { Providers } from '@tinycld/core/client/internal/components/Providers'
import { RootPages } from '@tinycld/core/client/internal/components/pages/RootPages'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { FrameLayer } from '@tinycld/core/client/internal/components/workspace/FrameLayer'
import { FilePickerSheetHost } from '@tinycld/core/client/internal/file-viewer/FilePickerSheetHost'
import { acceptLinkToken } from '@tinycld/core/client/internal/lib/accept-link-token'
import { removeViewedFiles } from '@tinycld/core/client/internal/lib/device-file'
import { tellEndedSessions } from '@tinycld/core/client/internal/lib/ended-session-notice'
import { startErrorReports } from '@tinycld/core/client/internal/lib/error-reports'
import { acceptServerHandoff } from '@tinycld/core/client/internal/lib/server-handoff'
import { ShortcutHelp } from '@tinycld/core/client/lib/shortcuts'

// Here and not in an effect: One reads the address after this module loads, and would write these parts back
acceptServerHandoff()
acceptLinkToken()
// Before a viewer can open: what an ended app left on a phone goes
removeViewedFiles()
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
                <RootPages />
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
