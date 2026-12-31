import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import {
    Building2,
    CircleUserRound,
    LockKeyhole,
    ScrollText,
    ShieldCheck,
    Tag,
    UserRoundPlus,
    UserRoundX,
    UsersRound,
} from 'lucide-react-native'

export const orgSettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'account-profile',
        path: 'profile',
        label: 'Profile',
        icon: CircleUserRound,
        group: 'Account',
    },
    {
        id: 'account-security',
        path: 'security',
        label: 'Security',
        icon: ShieldCheck,
        group: 'Account',
    },
    { id: 'account-labels', path: 'labels', label: 'Labels', icon: Tag, group: 'Account' },
    {
        id: 'account-access',
        path: 'account-access',
        label: 'Account access',
        icon: UserRoundX,
        group: 'Account',
    },
    {
        id: 'org-branding',
        path: 'organization',
        label: 'Branding',
        icon: Building2,
        group: 'Organization',
    },
    {
        id: 'members',
        path: 'members',
        label: 'Members',
        icon: UserRoundPlus,
        group: 'Organization',
    },
    { id: 'groups', path: 'groups', label: 'Groups', icon: UsersRound, group: 'Organization' },
    {
        id: 'audit-log',
        path: 'audit-log',
        label: 'Audit log',
        icon: ScrollText,
        group: 'Organization',
    },
    {
        id: 'system-sign-in-security',
        path: 'sign-in-security',
        label: 'Sign-in security',
        icon: LockKeyhole,
        group: 'System',
        operatorGroups: ['mfa'],
    },
]
