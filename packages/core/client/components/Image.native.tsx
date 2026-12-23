import { cacheKeyOf, type ImageProps } from '@tinycld/core/client/internal/components/image-props'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { NativeNitroImage, useImageLoader } from 'react-native-nitro-image'

/** A picture from an address. */
export function Image({
    url,
    cacheKey,
    fallback,
    fit = 'cover',
    className,
    style,
    accessibilityLabel,
    testID,
}: ImageProps) {
    const server = useServerAddress()
    const { user } = useAuth({ throwIfAnon: false })
    const key = url ? cacheKeyOf({ server, userId: user?.id }, url, cacheKey) : ''
    return (
        <View
            testID={testID}
            className={className}
            style={[{ overflow: 'hidden' }, style]}
            accessible={Boolean(accessibilityLabel)}
            accessibilityRole="image"
            accessibilityLabel={accessibilityLabel}
        >
            <Picture url={url} cacheKey={key} fallback={fallback} fit={fit} />
        </View>
    )
}

interface PictureProps extends Required<Pick<ImageProps, 'cacheKey' | 'fit'>> {
    url: ImageProps['url']
    fallback: ImageProps['fallback']
}

function Picture({ url, fallback, ...rest }: PictureProps) {
    return url ? <LoadedPicture url={url} fallback={fallback} {...rest} /> : fallback
}

function LoadedPicture({ url, cacheKey, fallback, fit }: PictureProps & { url: string }) {
    // The view asks the loader for the picture. `loadImage` refuses an animated one on Android.
    const image = useImageLoader({ url, options: { cacheKey } })
    const hasFailed = useHasFailed(image, fallback !== undefined)
    if (hasFailed) return fallback
    return (
        <NativeNitroImage
            image={image}
            // Not the address: a new address of the same picture must not clear the view
            recyclingKey={cacheKey}
            resizeMode={fit}
            style={{ width: '100%', height: '100%' }}
        />
    )
}

type Loader = ReturnType<typeof useImageLoader>

// The text of the loader on Android for an animated picture, which the view does show
const isAnimated = (error: unknown) => String(error).includes('not a Bitmap')

/** The view tells nobody that its picture did not load, so this asks the loader too. Both use one cache. */
function useHasFailed(image: Loader, isWatched: boolean): boolean {
    const [failed, setFailed] = useState<Loader>(undefined)
    useEffect(() => {
        if (!isWatched || !image || !('loadImage' in image)) return
        let isCurrent = true
        image.loadImage().catch((error: unknown) => {
            if (isCurrent && !isAnimated(error)) setFailed(() => image)
        })
        return () => {
            isCurrent = false
        }
    }, [image, isWatched])
    return image !== undefined && failed === image
}
