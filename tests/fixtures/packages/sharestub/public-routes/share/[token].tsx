import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { packagePublicHref } from '@tinycld/core/client/lib/org-routes'
import { useShareVisitor } from '@tinycld/core/client/lib/share-visitor'
import { type Href, useParams } from 'one'
import { SharedDocument } from '../../lib/SharedDocument'
import { askVisitor } from '../../lib/visitor'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/**
 * A public page: no sign-in, no frame and no records of a user are around it. A member with an own right goes to the app.
 * The page does not open the link before it knows who the visitor is.
 */
export default function SharePage() {
    const { token = '' } = useParams<{ token: string }>()
    const visitor = useShareVisitor(() => askVisitor(token), token)
    const target = visitor.kind === 'member' ? (visitor.href as Href | null) : null
    useLandingRedirect(`${packagePublicHref('sharestub')}/share/${token}`, target)
    if (visitor.kind === 'loading' || target !== null) return <LoadingState />
    return <SharedDocument token={token} />
}
