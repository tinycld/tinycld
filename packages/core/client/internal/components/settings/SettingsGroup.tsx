import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight } from 'lucide-react-native'
import type { Href } from 'one'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

/** A titled box with rows on the settings page. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View className="gap-2">
            <Text className="text-sm font-semibold text-muted-foreground">{title}</Text>
            <View className="overflow-hidden rounded-xl border border-border bg-surface">
                {children}
            </View>
        </View>
    )
}

interface SettingsLinkProps {
    label: string
    href: Href
    testID: string
}

/** A row that opens one settings screen. */
export function SettingsLink({ label, href, testID }: SettingsLinkProps) {
    const color = useThemeColor('muted-foreground')
    return (
        <PressableLink
            href={href}
            testID={testID}
            className="flex-row items-center gap-3 px-4 py-3.5"
        >
            <Text className="flex-1 text-base text-foreground">{label}</Text>
            <ChevronRight size={18} color={color} />
        </PressableLink>
    )
}
