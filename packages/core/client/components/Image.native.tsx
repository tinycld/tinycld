import { cacheKeyOf, type ImageProps } from '@tinycld/core/client/internal/components/image-props'
import type { PictureSize } from '@tinycld/core/client/internal/lib/picture-size'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useEffect, useEffectEvent, useState } from 'react'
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
    onError,
    onLoad,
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
            <Picture
                url={url}
                cacheKey={key}
                fallback={fallback}
                fit={fit}
                onError={onError}
                onLoad={onLoad}
            />
        </View>
    )
}

type LoadEvents = Pick<ImageProps, 'onError' | 'onLoad'>

interface PictureProps extends Required<Pick<ImageProps, 'cacheKey' | 'fit'>>, LoadEvents {
    url: ImageProps['url']
    fallback: ImageProps['fallback']
}

function Picture({ url, fallback, ...rest }: PictureProps) {
    return url ? <LoadedPicture url={url} fallback={fallback} {...rest} /> : fallback
}

function LoadedPicture(props: PictureProps & { url: string }) {
    const { url, cacheKey, fallback, fit, onError, onLoad } = props
    // The view asks the loader for the picture. `loadImage` refuses an animated one on Android.
    const image = useImageLoader({ url, options: { cacheKey } })
    const isWatched = fallback !== undefined || onError !== undefined || onLoad !== undefined
    const hasFailed = useHasFailed(image, isWatched, { onError, onLoad })
    if (hasFailed && fallback !== undefined) return fallback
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

/** The view tells nobody that its picture is there, or that it did not load, so this asks the loader too. Both use one cache. */
function useHasFailed(image: Loader, isWatched: boolean, events: LoadEvents): boolean {
    const [failed, setFailed] = useState<Loader>(undefined)
    // A new function in a render must not ask the loader again
    const reportError = useEffectEvent(() => events.onError?.())
    const reportLoad = useEffectEvent((size: PictureSize) => events.onLoad?.(size))
    useEffect(() => {
        if (!isWatched || !image || !('loadImage' in image)) return
        let isCurrent = true
        const loaded = ({ width, height }: PictureSize) => {
            if (isCurrent) reportLoad({ width, height })
        }
        image.loadImage().then(loaded, (error: unknown) => {
            if (!isCurrent || isAnimated(error)) return
            setFailed(() => image)
            reportError()
        })
        return () => {
            isCurrent = false
        }
    }, [image, isWatched])
    return image !== undefined && failed === image
}
