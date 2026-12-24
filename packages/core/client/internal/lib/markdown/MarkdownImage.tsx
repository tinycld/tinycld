import { type ReactNode, useEffect, useState } from 'react'
import { Image, type ImageStyle, Text, type TextStyle, View } from 'react-native'

/** The one part that a screen reader finds of a picture. With no text for it, the reader skips the picture. */
export function ImageLabel({ label, children }: { label?: string; children: ReactNode }) {
    if (!label) return <View aria-hidden>{children}</View>
    return (
        <View accessible accessibilityRole="image" accessibilityLabel={label}>
            {children}
        </View>
    )
}

/** The words in the place of a picture that does not load. */
export function PictureWords({ words, style }: { words: ReactNode; style?: TextStyle }) {
    return (
        <Text selectable style={style}>
            {words}
        </Text>
    )
}

interface Size {
    width: number
    height: number
}

function useImageSize(uri: string): Size | null {
    const [size, setSize] = useState<Size | null>(null)
    useEffect(() => {
        let isCurrent = true
        Image.getSize(
            uri,
            (width, height) => {
                if (isCurrent && width > 0 && height > 0) setSize({ width, height })
            },
            // The picture then has no size, and nothing shows
            () => {}
        )
        return () => {
            isCurrent = false
        }
    }, [uri])
    return size
}

function styleOf(size: Size | null, maxHeight: number | undefined): ImageStyle {
    const aspectRatio = size ? size.width / size.height : undefined
    if (maxHeight === undefined) return { width: '100%', aspectRatio }
    return {
        // Never larger than the picture. Until its size is known, the place is a square of the largest height.
        height: size ? Math.min(size.height, maxHeight) : maxHeight,
        aspectRatio: aspectRatio ?? 1,
        maxWidth: '100%',
        alignSelf: 'flex-start',
    }
}

interface MarkdownImageProps {
    uri: string
    maxHeight?: number
}

/**
 * A picture with the width of the text, or with a largest height. The one of the library asks for the size of the picture
 * again after each answer, with no end.
 */
export function MarkdownImage({ uri, maxHeight }: MarkdownImageProps) {
    const size = useImageSize(uri)
    return <Image source={{ uri }} resizeMode="contain" style={styleOf(size, maxHeight)} />
}
