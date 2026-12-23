import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { CircleUserRound, Tag, UsersRound } from 'lucide-react-native'

export const orgSettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'account-profile',
        path: 'profile',
        label: 'Profile',
        icon: CircleUserRound,
        group: 'Account',
    },
    { id: 'account-labels', path: 'labels', label: 'Labels', icon: Tag, group: 'Account' },
    { id: 'groups', path: 'groups', label: 'Groups', icon: UsersRound, group: 'Organization' },
]
