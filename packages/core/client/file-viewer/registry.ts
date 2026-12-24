import type { PreviewRegistryEntry, ShareEditorEntry } from '@tinycld/core/client/file-viewer/types'
import { registerParts } from '@tinycld/core/client/internal/file-viewer/previews-store'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'

/**
 * Gives the viewer of a type of file. `pattern` is a type (`text/csv`), a group (`image/*`), or `*` for all. Call it at
 * the top of a client module that surely loads. A package gives its viewers in the slot `core.previews`, which needs no
 * such module, and an entry of the slot wins over this. Of two calls with the same pattern, the last one wins.
 * `usePreviews` reads it.
 */
export function registerPreview(pattern: string, entry: PreviewRegistryEntry): void {
    registerParts(({ previews }) => previews.set(plainMimeType(pattern), entry))
}

/** Gives the editor of a type for the page of a share. The same rules as for `registerPreview`. */
export function registerShareEditor(mimeType: string, entry: ShareEditorEntry): void {
    registerParts(({ shareEditors }) => shareEditors.set(plainMimeType(mimeType), entry))
}
