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

/** Why the choices of a section are off, for web too: a browser does not get the hint of a control. */
export function UnavailableReason({ text, testID }: { text: string | undefined; testID: string }) {
    if (text === undefined) return null
    return (
        <Text
            testID={testID}
            accessibilityLiveRegion="polite"
            className="text-sm text-muted-foreground"
        >
            {text}
        </Text>
    )
}

export function SectionText({ children }: { children: string }) {
    return <Text className="text-sm text-muted-foreground">{children}</Text>
}
