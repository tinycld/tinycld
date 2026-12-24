import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Sparkles, Workflow } from 'lucide-react-native'

export const automationSettingsLinks: readonly CoreSettingsLink[] = [
    {
        id: 'account-rules',
        path: 'rules',
        label: 'Rules',
        icon: Workflow,
        group: 'Account',
        isForGuests: false,
    },
    {
        id: 'ai-classification',
        path: 'ai-classification',
        label: 'AI classification',
        icon: Sparkles,
        group: 'Organization',
    },
]
