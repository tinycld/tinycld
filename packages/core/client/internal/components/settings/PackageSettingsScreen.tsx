import { findSettingsScreen } from '@ferrobase/client/packages'
import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import { PackageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { useHasPackageSettings } from '@tinycld/core/client/internal/lib/closed-packages'
import { usePackages } from '@tinycld/core/client/lib/packages'
import type { ReactNode } from 'react'

interface PackageSettingsScreenProps {
    packageName: string
    id: string
}

/** One settings screen of a package. The bundle loads it when the user opens it. */
export function PackageSettingsScreen({ packageName, id }: PackageSettingsScreenProps) {
    const screen = findSettingsScreen(usePackages(), packageName, id)
    if (screen === undefined) {
        return (
            <SettingsPage title="Not found">
                <EmptyState message={`There is no settings screen "${packageName}/${id}".`} />
            </SettingsPage>
        )
    }
    return (
        <SettingsPage title={screen.label}>
            <PackageGate name={packageName}>
                <SharedOnlyGate packageName={packageName}>
                    <AudienceGate id={screen.id}>
                        <ScreenContent packageName={packageName} screen={screen} />
                    </AudienceGate>
                </SharedOnlyGate>
            </PackageGate>
        </SettingsPage>
    )
}

function SharedOnlyGate({ packageName, children }: { packageName: string; children: ReactNode }) {
    const hasSettings = useHasPackageSettings()
    if (hasSettings(packageName)) return children
    return <EmptyState message="A guest has no settings in this app." />
}

interface ScreenContentProps {
    packageName: string
    screen: NonNullable<ReturnType<typeof findSettingsScreen>>
}

function ScreenContent({ packageName, screen }: ScreenContentProps) {
    const {
        data: loaded,
        isError,
        refetch,
    } = useQuery({
        queryKey: ['core', 'settings-screen', packageName, screen.id],
        queryFn: () => screen.load(),
        staleTime: Number.POSITIVE_INFINITY,
    })
    if (loaded) {
        const Content = loaded.default
        return <Content />
    }
    if (isError) {
        const retry = () => void refetch()
        return (
            <LoadFailure testID="settings-screen-failure" what="page" isVisible onRetry={retry} />
        )
    }
    return <LoadingState />
}
