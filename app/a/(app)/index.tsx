import { Landing } from '@tinycld/core/components/workspace/Landing'
import { APP_PREFIX } from '@tinycld/core/lib/org-routes'

export default function AppStart() {
    return <Landing from={APP_PREFIX} />
}
