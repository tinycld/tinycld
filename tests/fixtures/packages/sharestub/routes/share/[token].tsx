import { PublicDataProvider } from '@tinycld/core/client/lib/data-context'
import { useParams } from 'one'
import { SharedDocument } from '../../lib/SharedDocument'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/**
 * A page of a package is behind the sign-in until a package can have a public one (G33). `PublicDataProvider` stands for
 * the public page: below it, nothing gets the records of the user who is signed in.
 */
export default function SharePage() {
    const { token = '' } = useParams<{ token: string }>()
    return (
        <PublicDataProvider>
            <SharedDocument token={token} />
        </PublicDataProvider>
    )
}
