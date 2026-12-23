import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Info } from 'lucide-react-native'

export const settingsSettingsLinks: readonly CoreSettingsLink[] = [
    { id: 'account-about', path: 'about', label: 'About', icon: Info, group: 'About' },
]
