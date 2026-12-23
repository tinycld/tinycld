import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Info, Palette, Server } from 'lucide-react-native'

export const settingsSettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'account-appearance',
        path: 'appearance',
        label: 'Appearance',
        icon: Palette,
        group: 'Account',
    },
    {
        id: 'account-servers',
        path: 'servers',
        label: 'Servers',
        icon: Server,
        group: 'This device',
    },
    { id: 'account-about', path: 'about', label: 'About', icon: Info, group: 'About' },
]
