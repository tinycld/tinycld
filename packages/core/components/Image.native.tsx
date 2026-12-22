import type { ImageProps } from '@tinycld/core/components/image-props'
import { View } from 'react-native'
import { NativeNitroImage, useImageLoader } from 'react-native-nitro-image'

/** A picture from an address. */
export function Image({
    url,
    cacheKey = url,
    fit = 'cover',
    className,
    style,
    accessibilityLabel,
    testID,
}: ImageProps) {
    // The view asks the loader for the picture. `loadImage` refuses an animated one on Android.
    const image = useImageLoader({ url, options: { cacheKey } })
    return (
        <View
            testID={testID}
            className={className}
            style={[{ overflow: 'hidden' }, style]}
            accessible={Boolean(accessibilityLabel)}
            accessibilityRole="image"
            accessibilityLabel={accessibilityLabel}
        >
            <NativeNitroImage
                image={image}
                // Not the address: a new address of the same picture must not clear the view
                recyclingKey={cacheKey}
                resizeMode={fit}
                style={{ width: '100%', height: '100%' }}
            />
        </View>
    )
}
