import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { coreSettingsLinks } from '@tinycld/core/client/internal/components/settings/core-settings-links'
import { requireSettingsLink } from '@tinycld/core/client/internal/components/settings/require-settings-link'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import type { ReactNode } from 'react'

interface CoreSettingsScreenProps {
    /** The id of a row of `links/`. Its prefix gives the audience. */
    id: string
    title: string
    /** A help topic. A later task shows it with a help icon; until then the screen does not read it. */
    help?: string
    /** Brings its own scroll view. */
    children: ReactNode
}

/**
 * The frame of each settings screen of core: the title, the way back and the check of the role. Hooks of the component
 * that renders it run before that check, so the content is a component of its own.
 */
export function CoreSettingsScreen({ id, title, children }: CoreSettingsScreenProps) {
    requireSettingsLink(coreSettingsLinks, id)
    return (
        <SettingsPage title={title}>
            <AudienceGate id={id}>{children}</AudienceGate>
        </SettingsPage>
    )
}
