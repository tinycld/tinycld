import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { PublicDataProvider } from '@tinycld/core/client/lib/data-context'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useShareVisitor } from '@tinycld/core/client/lib/share-visitor'
import { type Href, useParams } from 'one'
import { SharedDocument } from '../../lib/SharedDocument'
import { askVisitor } from '../../lib/visitor'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/**
 * A page of a package is behind the sign-in until a package can have a public one (G33). `PublicDataProvider` stands for
 * the public page: below it, nothing gets the records of the user who is signed in.
 */
export default function SharePage() {
    const { token = '' } = useParams<{ token: string }>()
    return (
        <PublicDataProvider>
            <Visit token={token} />
        </PublicDataProvider>
    )
}

/**
 * A member with an own right goes to the app. The page does not open the link before it knows who the visitor is.
 */
function Visit({ token }: { token: string }) {
    const visitor = useShareVisitor(() => askVisitor(token), token)
    const target = visitor.kind === 'member' ? (visitor.href as Href | null) : null
    useLandingRedirect(`${packageHref('sharestub')}/share/${token}`, target)
    if (visitor.kind === 'loading' || target !== null) return <LoadingState />
    return <SharedDocument token={token} />
}
