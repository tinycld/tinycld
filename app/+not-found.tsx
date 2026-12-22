import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { EmptyState } from '@tinycld/core/components/EmptyState'

/** For an address that no page has. The root layout shows it inside the frame. */
export default function NotFound() {
    return (
        <>
            <DocumentTitle title="Not found" />
            <EmptyState message="Not found" action={{ label: 'Go to the start', href: '/' }} />
        </>
    )
}
