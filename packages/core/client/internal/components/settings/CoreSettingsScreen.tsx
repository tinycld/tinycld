import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import type { ReactNode } from 'react'

interface CoreSettingsScreenProps {
    /** The id of the screen, as in its row of `links/`. Its prefix gives the audience. */
    id: string
    title: string
    /** A help topic. A later task shows it with a help icon; until then the screen does not read it. */
    help?: string
    /** Brings its own scroll view. */
    children: ReactNode
}

/** The frame of each settings screen of core: the title, the way back and the check of the role. */
export function CoreSettingsScreen({ id, title, children }: CoreSettingsScreenProps) {
    return (
        <SettingsPage title={title}>
            <AudienceGate id={id}>{children}</AudienceGate>
        </SettingsPage>
    )
}
