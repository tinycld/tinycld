import type { DefaultPreviews } from '@tinycld/core/client/internal/file-viewer/pick-preview'
import { AudioPreview } from '@tinycld/core/client/internal/file-viewer/previews/AudioPreview'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'
import { ImagePreview } from '@tinycld/core/client/internal/file-viewer/previews/ImagePreview'
import { PdfPreview } from '@tinycld/core/client/internal/file-viewer/previews/PdfPreview'
import { TextPreview } from '@tinycld/core/client/internal/file-viewer/previews/TextPreview'
import { VideoPreview } from '@tinycld/core/client/internal/file-viewer/previews/VideoPreview'
import { Platform } from 'react-native'

const TEXT = { preview: TextPreview }

/** On a phone, these files have the card with the download: the app has no viewer for them there (G38). */
const WEB_ONLY = {
    'audio/*': { preview: AudioPreview },
    'video/*': { preview: VideoPreview },
}

/** The image view of a phone cannot read an SVG. A browser runs no script of an SVG in an `<img>`. */
const NATIVE_ONLY = { 'image/svg+xml': TEXT }

/**
 * The viewers of core. A table that the registry reads, and not calls of `registerPreview`: a bundle can leave out a module
 * that only registers. The one with a large library, `PdfCanvasViewer`, loads it at its first use on the web.
 */
export const DEFAULT_PREVIEWS: DefaultPreviews = {
    'image/*': { preview: ImagePreview },
    'application/pdf': { preview: PdfPreview },
    'text/*': TEXT,
    'application/javascript': TEXT,
    'application/json': TEXT,
    'application/xml': TEXT,
    ...(Platform.OS === 'web' ? WEB_ONLY : NATIVE_ONLY),
    '*': { preview: GenericPreview },
}
