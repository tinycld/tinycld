import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { coreSettingsLinks } from '@tinycld/core/client/internal/components/settings/core-settings-links'
import { requireSettingsLink } from '@tinycld/core/client/internal/components/settings/require-settings-link'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import type { ReactNode } from 'react'

interface CoreSettingsScreenProps {
    /** The id of a row of `links/`. Its prefix gives the audience. */
    id: string
    title: string
    /** The topic that explains the screen. An icon beside the title opens it. */
    help?: HelpTopicId
    /** Brings its own scroll view. */
    children: ReactNode
}

/**
 * The frame of each settings screen of core: the title, the way back and the check of the role. Hooks of the component
 * that renders it run before that check, so the content is a component of its own.
 */
export function CoreSettingsScreen({ id, title, help, children }: CoreSettingsScreenProps) {
    requireSettingsLink(coreSettingsLinks, id)
    return (
        <SettingsPage title={title} help={help}>
            <AudienceGate id={id}>{children}</AudienceGate>
        </SettingsPage>
    )
}
