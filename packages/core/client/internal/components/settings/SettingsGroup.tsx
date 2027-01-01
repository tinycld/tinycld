import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { OptionalIcon } from '@tinycld/core/client/internal/components/OptionalIcon'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import type { Href } from 'one'
import type { ReactNode, Ref } from 'react'
import { Text, type TextInstance, View } from 'react-native'

interface GroupTitleProps {
    title: string
    ref?: Ref<TextInstance>
}

/** The title of a group whose rows are in a list, and so not in the box of a `SettingsGroup`. */
export function GroupTitle({ title, ref }: GroupTitleProps) {
    return (
        <Text
            ref={ref}
            accessibilityRole="header"
            className="text-sm font-semibold text-muted-foreground"
        >
            {title}
        </Text>
    )
}

interface SettingsGroupProps {
    title: string
    titleRef?: Ref<TextInstance>
    children: ReactNode
}

/** A titled box with rows on the settings page. */
export function SettingsGroup({ title, titleRef, children }: SettingsGroupProps) {
    return (
        <View className="gap-2">
            <GroupTitle ref={titleRef} title={title} />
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
    icon?: LucideIcon
}

/** A row that opens one settings screen. */
export function SettingsLink({ label, href, testID, icon }: SettingsLinkProps) {
    const color = useThemeColor('muted-foreground')
    return (
        <PressableLink
            href={href}
            testID={testID}
            className="flex-row items-center gap-3 px-4 py-3.5"
        >
            <OptionalIcon icon={icon} size={18} color={color} />
            <Text className="flex-1 text-base text-foreground">{label}</Text>
            <ChevronRight size={18} color={color} />
        </PressableLink>
    )
}
