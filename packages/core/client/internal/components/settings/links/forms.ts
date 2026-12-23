import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { ClipboardList } from 'lucide-react-native'

export const formsSettingsLinks: readonly CoreSettingsLink[] = [
    { id: 'forms', path: 'forms', label: 'Forms', icon: ClipboardList, group: 'Organization' },
]
