import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { coreSettingsLinks } from '@tinycld/core/client/internal/components/settings/core-settings-links'
import { requireSettingsLink } from '@tinycld/core/client/internal/components/settings/require-settings-link'
import { SettingsPage } from '@tinycld/core/client/internal/components/settings/SettingsPage'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import type { ReactNode } from 'react'
import { View } from 'react-native'

interface CoreSettingsScreenProps {
    /** The id of a row of `links/`. Its prefix gives the audience. */
    id: string
    title: string
    /** The topic that explains the screen. An icon beside the title opens it. */
    help?: HelpTopicId
    /**
     * The content is a virtual list, which scrolls itself. In the scroll view of the frame it would put each of its rows
     * in the page. The list then has its own padding and column.
     */
    isVirtualList?: boolean
    /** The groups of the screen, in the column of the frame. They bring no scroll view. */
    children: ReactNode
}

/**
 * The frame of each settings screen of core: the title, the way back, the check of the role and the scroll view. Hooks of
 * the component that renders it run before that check, so the content is a component of its own.
 */
export function CoreSettingsScreen({
    id,
    title,
    help,
    isVirtualList = false,
    children,
}: CoreSettingsScreenProps) {
    requireSettingsLink(coreSettingsLinks, id)
    const content = isVirtualList ? children : <ScrolledColumn>{children}</ScrolledColumn>
    return (
        <SettingsPage title={title} help={help}>
            <AudienceGate id={id}>{content}</AudienceGate>
        </SettingsPage>
    )
}

function ScrolledColumn({ children }: { children: ReactNode }) {
    return (
        <KeyboardScrollView contentContainerClassName="p-4">
            <View className="w-full max-w-[640px] gap-6 self-center">{children}</View>
        </KeyboardScrollView>
    )
}
