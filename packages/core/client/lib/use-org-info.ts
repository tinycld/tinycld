export interface OrgBranding {
    id: string
    name: string
    logoUrl: string
    logoCrop: string
}

/** The name and the logo of the organization. The server does not have them yet (lane 1g), so there is none. */
export const useOrgInfo = (): { org: OrgBranding | null } => ({ org: null })
