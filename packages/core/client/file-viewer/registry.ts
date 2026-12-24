import type { PreviewRegistryEntry, ShareEditorEntry } from '@tinycld/core/client/file-viewer/types'
import { DEFAULT_PREVIEWS } from '@tinycld/core/client/internal/file-viewer/default-previews'
import { pickPreview } from '@tinycld/core/client/internal/file-viewer/pick-preview'

const previews = new Map<string, PreviewRegistryEntry>()
const shareEditors = new Map<string, ShareEditorEntry>()

/**
 * Gives the viewer of a type of file. `pattern` is a type (`text/csv`), a group (`image/*`), or `*` for all. Call it at
 * the top of a client module that surely loads. A package gives its viewers in the slot `core.previews`, which needs no
 * such module. When two packages give the same pattern, the last call wins.
 */
export function registerPreview(pattern: string, entry: PreviewRegistryEntry): void {
    previews.set(pattern, entry)
}

/**
 * The full type wins over the group, and the group over `*`. Each viewer of a package wins over the ones of core. Call it
 * when `usePreviewsReady` is true: before, the viewers of the slot are not there.
 */
export function getPreviewEntry(mimeType: string): PreviewRegistryEntry {
    return pickPreview(mimeType, previews, DEFAULT_PREVIEWS)
}

/** Gives the editor of a type for the page of a share. When two packages give the same type, the last call wins. */
export function registerShareEditor(mimeType: string, entry: ShareEditorEntry): void {
    shareEditors.set(mimeType, entry)
}

/** Call it when `usePreviewsReady` is true, as `getPreviewEntry`. */
export function getShareEditor(mimeType: string): ShareEditorEntry | undefined {
    return shareEditors.get(mimeType)
}
