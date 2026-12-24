import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { thumbnailFileOf } from '@tinycld/core/client/internal/file-viewer/thumbnail-file'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { thumbnailAddress } from '@tinycld/core/shared/lib/thumbnail-address'

/**
 * The address of the picture that shows `source` in a list. `url` is null while there is none that works, and also when
 * the file has no picture: show an icon then. For `renew` and for what to do with `url`, see `useFileUrl`. It works only
 * below `DataProvider`, so never on the page of a share link: with no user it throws.
 */
export function useThumbnailUrl(source: FilePreviewSource | null): {
    url: string | null
    renew: () => void
} {
    const file = thumbnailFileOf(source)
    const { url, renew } = useFileUrl(file?.id)
    if (url === null || !file?.size) return { url, renew }
    return { url: thumbnailAddress(url, file.size), renew }
}
