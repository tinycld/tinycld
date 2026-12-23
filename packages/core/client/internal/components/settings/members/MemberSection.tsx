import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

/** A part of the drawer of a member. */
export function MemberSection({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View className="gap-2">
            <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
                {title}
            </Text>
            {children}
        </View>
    )
}

export function SectionText({ children }: { children: string }) {
    return <Text className="text-sm text-muted-foreground">{children}</Text>
}
