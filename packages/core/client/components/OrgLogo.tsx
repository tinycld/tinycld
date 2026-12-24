import { AvatarCircle } from '@tinycld/core/client/components/Avatar'
import { thumbOf } from '@tinycld/core/client/lib/use-avatar-url'
import type { OrgBranding } from '@tinycld/core/client/lib/use-org-info'
import { parseCrop } from '@tinycld/core/shared/lib/avatar'
import type { ReactNode } from 'react'

interface OrgLogoProps {
    /** `org` of `useOrgInfo`. */
    org: OrgBranding | null
    size?: number
    /** Shows when `org` is null. */
    fallback?: ReactNode
}

/** The mark of the organization, in the shape of the frame in the settings: the logo, or else the initials of the name, also when the logo does not load. */
export function OrgLogo({ org, size = 36, fallback = null }: OrgLogoProps) {
    if (org === null) return fallback
    const crop = parseCrop(org.logoCrop)
    const picture = org.logoUrl ? { url: thumbOf(org.logoUrl, crop), crop } : undefined
    return (
        <AvatarCircle
            user={{ name: org.name || 'Organization' }}
            picture={picture}
            size={size}
            shape="squircle"
            ground="neutral"
            testID="org-logo"
        />
    )
}
