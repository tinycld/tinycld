import { PackageHelpScreen } from '@tinycld/core/client/internal/components/help/PackageHelpScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function PackageHelp() {
    // Of this route, not of the address: on native the page stays below the one that opens over it
    const params = useParams<{ package: string }>()
    return <PackageHelpScreen packageName={params.package ?? ''} />
}
