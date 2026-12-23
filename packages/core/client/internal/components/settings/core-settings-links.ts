// Each area edits only its own list in `links/`. Inside a group, the rows have the order of this file, then of a list.
import { automationSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/automation'
import { formsSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/forms'
import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { notifySettingsLinks } from '@tinycld/core/client/internal/components/settings/links/notify'
import { orgSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/org'
import { searchSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/search'
import { settingsSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/settings'

export const coreSettingsLinks: readonly CoreSettingsLink[] = [
    ...orgSettingsLinks,
    ...formsSettingsLinks,
    ...automationSettingsLinks,
    ...notifySettingsLinks,
    ...searchSettingsLinks,
    ...settingsSettingsLinks,
]
