import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { EmailLinkPage } from '@tinycld/core/client/internal/components/connect/EmailLinkPage'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ConfirmEmail() {
    return (
        <WithSession>
            <DocumentTitle title="Change your email" includeOrg={false} />
            <EmailLinkPage page="/a/confirm-email" />
        </WithSession>
    )
}
