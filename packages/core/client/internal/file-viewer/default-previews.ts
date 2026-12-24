import type { DefaultPreviews } from '@tinycld/core/client/internal/file-viewer/pick-preview'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'

/**
 * The viewers of core. A table that the registry reads, and not calls of `registerPreview`: a bundle can leave out a module
 * that only registers. A viewer with a large library goes through `lazyPart`.
 */
export const DEFAULT_PREVIEWS: DefaultPreviews = {
    '*': { preview: GenericPreview },
}
