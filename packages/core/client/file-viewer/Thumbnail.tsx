import { Image } from '@tinycld/core/client/components/Image'
import { getFileIconForMime } from '@tinycld/core/client/file-viewer/file-icons'
import type { ThumbnailProps } from '@tinycld/core/client/file-viewer/types'
import { useThumbnailUrl } from '@tinycld/core/client/file-viewer/use-thumbnail-url'
import { thumbnailFileOf } from '@tinycld/core/client/internal/file-viewer/thumbnail-file'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { View } from 'react-native'

/**
 * A square of `size` with the small picture of a file, or with the icon of its type. A screen reader skips it, so the name
 * of the file must be beside it. With an address of its own (`source.url`), it also works on a page with no user.
 */
export function Thumbnail({ source, size = 120 }: ThumbnailProps) {
    // Only a picture needs the user, and the hook of its address throws with none
    if (thumbnailFileOf(source) === null) return <TypeIcon source={source} size={size} />
    return <Picture source={source} size={size} />
}

type SizedProps = Required<ThumbnailProps>

function Picture({ source, size }: SizedProps) {
    const { url, cacheKey, renew } = useThumbnailUrl(source)
    return (
        <Image
            // Another file gets its own element: the old one shows its picture until the next one is there
            key={cacheKey}
            url={url}
            cacheKey={cacheKey}
            onError={renew}
            fallback={<TypeIcon source={source} size={size} />}
            className="shrink-0 rounded"
            style={{ width: size, height: size }}
        />
    )
}

function TypeIcon({ source, size }: SizedProps) {
    const { icon: Icon, color } = getFileIconForMime(source.mimeType)
    const iconColor = useThemeColor(color)
    return (
        // A square as the picture: at the full width it takes the place of the name beside it
        <View
            className="shrink-0 items-center justify-center"
            style={{ width: size, height: size }}
        >
            <Icon size={size / 3} color={iconColor} />
        </View>
    )
}
