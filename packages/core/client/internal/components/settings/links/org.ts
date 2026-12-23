import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Building2, Tag, UsersRound } from 'lucide-react-native'

export const orgSettingsLinks: readonly CoreSettingsLink[] = [
    { id: 'account-labels', path: 'labels', label: 'Labels', icon: Tag, group: 'Account' },
    {
        id: 'org-branding',
        path: 'organization',
        label: 'Branding',
        icon: Building2,
        group: 'Organization',
    },
    { id: 'groups', path: 'groups', label: 'Groups', icon: UsersRound, group: 'Organization' },
]
