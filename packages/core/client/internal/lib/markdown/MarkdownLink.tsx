import type { KeyboardEvent, ReactNode } from 'react'
import { Platform, Text, type TextStyle } from 'react-native'

interface MarkdownLinkProps {
    hint?: string
    onPress: () => void
    style?: TextStyle
    children: ReactNode
}

/** A link in a line of text. A screen reader says the text of the link, so there is no label. */
export function MarkdownLink({ hint, onPress, style, children }: MarkdownLinkProps) {
    const pressOnEnter = (event: KeyboardEvent) => {
        if (event.key !== 'Enter') return
        // A topic opens in a drawer, which takes the focus at once. The rest of the key would then press its first button,
        // which closes it.
        event.preventDefault()
        // A held key sends the event again and again, and each one would open a tab
        if (!event.repeat) onPress()
    }
    // A `Pressable` cannot stand in a line of text. The `Text` of React Native Web gets the focus as a link, but it does
    // not press on Enter. The types of React Native do not have the property.
    const webProps = Platform.OS === 'web' ? { onKeyDown: pressOnEnter } : null
    return (
        <Text
            {...webProps}
            accessibilityRole="link"
            accessibilityHint={hint}
            onPress={onPress}
            style={style}
        >
            {children}
        </Text>
    )
}
