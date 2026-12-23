import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { LoadErrorCard } from '@tinycld/core/client/internal/components/connect/LoadErrorCard'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const MESSAGE =
    'This version of the app cannot confirm an email address. The app did not use the link, so it still works.'

/** `linkInUrl` sends the native app here for a link to a page that the app does not have. */
export default function UnsupportedLink() {
    return (
        <>
            <DocumentTitle title="Link" includeOrg={false} />
            <LoadErrorCard title="The app cannot open this link" message={MESSAGE} />
        </>
    )
}
