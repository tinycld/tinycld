import { BrandColorSection } from '@tinycld/core/client/internal/components/settings/BrandColorSection'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { OrgLogoSection } from '@tinycld/core/client/internal/components/settings/OrgLogoSection'
import { OrgNameSection } from '@tinycld/core/client/internal/components/settings/OrgNameSection'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'

/** What the organization looks like for each user and visitor. */
export function BrandingScreen() {
    return (
        <CoreSettingsScreen
            id="org-branding"
            title="Branding"
            help="core:organization-branding"
        >
            <Branding />
        </CoreSettingsScreen>
    )
}

function Branding() {
    const { branding, isReady, isError, retry, save } = useOrgBranding()
    // An empty form would look like an organization with no name
    if (!isReady) {
        return <LoadFailure testID="branding-failure" isVisible={isError} onRetry={retry} />
    }
    return (
        <>
            <OrgNameSection stored={branding?.name ?? ''} save={save} />
            <OrgLogoSection branding={branding} save={save} />
            <BrandColorSection stored={branding?.brand_color ?? ''} save={save} />
        </>
    )
}
