import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { HardDrive } from 'lucide-react-native'

export const searchSettingsLinks: readonly CoreSettingsLink[] = [
    { id: 'storage', path: 'storage', label: 'Storage', icon: HardDrive, group: 'Organization' },
]
