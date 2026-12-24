import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Info, LayoutGrid, Palette, Server } from 'lucide-react-native'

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
    { id: 'system-apps', path: 'apps', label: 'Apps', icon: LayoutGrid, group: 'System' },
    { id: 'account-about', path: 'about', label: 'About', icon: Info, group: 'About' },
]
