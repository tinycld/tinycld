import { Landing } from '@tinycld/core/client/internal/components/workspace/Landing'
import { APP_PREFIX } from '@tinycld/core/client/lib/org-routes'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function AppStart() {
    return <Landing from={APP_PREFIX} />
}
