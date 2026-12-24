import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { AreaPage } from '@tinycld/core/client/internal/components/AreaPage'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { ReactNode } from 'react'

const BACK = { testID: 'settings-back', label: 'Back to the settings', href: appHref('settings') }

interface SettingsPageProps {
    /** The name of the screen. The settings page itself has none. */
    title?: string
    /** The topic that explains the screen. An icon beside the title opens it. */
    help?: HelpTopicId
    children: ReactNode
}

/** The header of a settings page. A screen below the settings page has a way back to it. */
export function SettingsPage({ title, help, children }: SettingsPageProps) {
    const helpIcon = help === undefined ? null : <HelpIcon topic={help} />
    return (
        <AreaPage area="Settings" title={title} back={BACK} action={helpIcon}>
            {children}
        </AreaPage>
    )
}
