import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'

export interface ThumbnailFile {
    id: string
    /** Null when the file is itself a thumbnail. */
    size: string | null
}

/** The types that the server makes a thumbnail of. It refuses each other one, such as HEIC and SVG. */
const TYPES_WITH_THUMBNAIL = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** The stored file that shows `source` in a list, or null when an icon must do it. */
export function thumbnailFileOf(source: FilePreviewSource | null): ThumbnailFile | null {
    // A signed-in user can see a shared file of another person, for which the server gives no signed address
    if (source === null || source.url !== undefined) return null
    const { fileId, mimeType, thumbnailFileId, thumbnailSize } = source
    if (thumbnailFileId) return { id: thumbnailFileId, size: null }
    // Not the full image: a list would load many MB
    if (!thumbnailSize || !TYPES_WITH_THUMBNAIL.has(plainMimeType(mimeType))) return null
    return { id: fileId, size: thumbnailSize }
}
