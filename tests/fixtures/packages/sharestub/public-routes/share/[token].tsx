import { useParams } from 'one'
import { SharedDocument } from '../../lib/SharedDocument'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A public page: no sign-in, no frame and no records of a user are around it. */
export default function SharePage() {
    const { token = '' } = useParams<{ token: string }>()
    return <SharedDocument token={token} />
}
