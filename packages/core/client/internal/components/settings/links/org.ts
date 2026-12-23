import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Building2 } from 'lucide-react-native'

export const orgSettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'org-branding',
        path: 'organization',
        label: 'Branding',
        icon: Building2,
        group: 'Organization',
    },
]
