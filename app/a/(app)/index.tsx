import { Landing } from '@tinycld/core/components/workspace/Landing'
import { APP_PREFIX } from '@tinycld/core/lib/org-routes'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/components/AppErrorBoundary'

export default function AppStart() {
    return <Landing from={APP_PREFIX} />
}
