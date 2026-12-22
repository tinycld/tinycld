import type { ImageProps } from '@tinycld/core/components/image-props'
import { View } from 'react-native'

/** A picture from an address. */
export function Image({
    url,
    fit = 'cover',
    className,
    style,
    accessibilityLabel = '',
    testID,
}: ImageProps) {
    return (
        <View testID={testID} className={className} style={[{ overflow: 'hidden' }, style]}>
            <img
                src={url}
                alt={accessibilityLabel}
                // A drag of the browser would take the place of the app's own drag
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: fit }}
            />
        </View>
    )
}
