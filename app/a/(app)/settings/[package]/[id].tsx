import { PackageSettingsScreen } from '@tinycld/core/client/internal/components/settings/PackageSettingsScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function PackageSettings() {
    // Of this route, not of the address: on native the page stays below the one that opens over it
    const params = useParams<{ package: string; id: string }>()
    return <PackageSettingsScreen packageName={params.package ?? ''} id={params.id ?? ''} />
}
