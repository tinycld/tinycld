import { usePublicConfig } from '@tinycld/core/client/internal/lib/use-public-config'
import type { PublicConfig } from '@tinycld/core/shared/internal/lib/public-config'

export interface OrgBranding {
    /** Empty for an organization that has only a logo. */
    name: string
    /** The whole picture, as for a dialog that sets the crop. `OrgLogo` loads the small one. */
    logoUrl: string | null
    /** The crop of the logo, for `parseCrop`. */
    logoCrop: string | null
}

function brandingOf(
    address: string | null,
    { name, logoUrl, logoCrop }: PublicConfig['org']
): OrgBranding | null {
    if (name === null && logoUrl === null) return null
    // The server gives a path, because it does not know the address that this client uses
    return { name: name ?? '', logoUrl: logoUrl && `${address}${logoUrl}`, logoCrop }
}

/**
 * The name and the logo of the organization, also on a page with no user. `org` is null until the server answers, and
 * when the organization has no name and no logo. A change that another user makes shows after the next load of the app.
 */
export function useOrgInfo(): { org: OrgBranding | null; isPending: boolean } {
    const { address, config, isPending } = usePublicConfig()
    return { org: config ? brandingOf(address, config.org) : null, isPending }
}
