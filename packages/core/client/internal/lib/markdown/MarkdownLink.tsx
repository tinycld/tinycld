import { pressOnEnter } from '@tinycld/core/client/internal/lib/press-on-enter'
import type { ReactNode } from 'react'
import { Pressable, Text, type TextStyle } from 'react-native'

interface MarkdownLinkProps {
    hint?: string
    onPress: () => void
    style?: TextStyle
    children: ReactNode
}

/**
 * A link in a line of text, where a `Pressable` cannot stand. A screen reader says the text of the link, so there is no
 * label.
 */
export function MarkdownLink({ hint, onPress, style, children }: MarkdownLinkProps) {
    return (
        <Text
            {...pressOnEnter(onPress)}
            accessibilityRole="link"
            accessibilityHint={hint}
            onPress={onPress}
            style={style}
        >
            {children}
        </Text>
    )
}

interface PictureLinkProps {
    label: string
    onPress: () => void
    children: ReactNode
}

/** A picture that is a link. */
export function PictureLink({ label, onPress, children }: PictureLinkProps) {
    return (
        <Pressable
            {...pressOnEnter(onPress)}
            accessibilityRole="link"
            accessibilityLabel={label}
            onPress={onPress}
        >
            {children}
        </Pressable>
    )
}
