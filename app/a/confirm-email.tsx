import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { EmailLinkPage } from '@tinycld/core/client/internal/components/connect/EmailLinkPage'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ConfirmEmail() {
    return (
        <>
            <DocumentTitle title="Change your email" includeOrg={false} />
            <EmailLinkPage page="/a/confirm-email" />
        </>
    )
}
