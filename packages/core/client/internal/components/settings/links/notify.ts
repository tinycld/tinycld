import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Bell } from 'lucide-react-native'

export const notifySettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'account-notifications',
        path: 'notifications',
        label: 'Notifications',
        icon: Bell,
        group: 'Account',
    },
]
