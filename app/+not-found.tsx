import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** For an address that no page has. The root layout shows it inside the frame. */
export default function NotFound() {
    return (
        <>
            <DocumentTitle title="Not found" />
            <EmptyState message="Not found" action={{ label: 'Go to the start', href: '/' }} />
        </>
    )
}
