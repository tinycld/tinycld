import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { declaredTerms } from '@tinycld/core/client/internal/lib/terms/declared-terms'
import { Info, LayoutGrid, Palette, ScrollText, Server } from 'lucide-react-native'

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
    {
        id: 'system-package-terms',
        path: 'package-terms',
        label: 'App terms',
        icon: ScrollText,
        group: 'System',
        isVisible: () => declaredTerms().length > 0,
    },
    { id: 'account-about', path: 'about', label: 'About', icon: Info, group: 'About' },
]
