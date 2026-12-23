import type { ImageProps } from '@tinycld/core/client/internal/components/image-props'
import { useState } from 'react'
import { View } from 'react-native'

/** A picture from an address. */
export function Image({
    url,
    fallback,
    fit = 'cover',
    className,
    style,
    accessibilityLabel = '',
    testID,
    onError,
    onLoad,
}: ImageProps) {
    // The address and not a flag, so a new address gets its own try
    const [failedUrl, setFailedUrl] = useState<string | null>(null)
    const box = { testID, className, style: [{ overflow: 'hidden' as const }, style] }
    if (!url || (url === failedUrl && fallback !== undefined)) {
        const label = accessibilityLabel || undefined
        return (
            <View {...box} accessibilityRole={label && 'image'} accessibilityLabel={label}>
                {fallback}
            </View>
        )
    }
    return (
        <View {...box}>
            <img
                src={url}
                alt={accessibilityLabel}
                onError={() => {
                    setFailedUrl(url)
                    onError?.()
                }}
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
                    onLoad?.({ width: naturalWidth, height: naturalHeight })
                }
                // A drag of the browser would take the place of the app's own drag
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: fit }}
            />
        </View>
    )
}
