import type { PreviewRegistryEntry, ShareEditorEntry } from '@tinycld/core/client/file-viewer/types'

const previews = new Map<string, PreviewRegistryEntry>()
const shareEditors = new Map<string, ShareEditorEntry>()

/**
 * Gives the viewer of a type of file. `pattern` is a type (`text/csv`), a group (`image/*`), or `*` for all. Call it at
 * the top of a client module of the package. When two packages give the same pattern, the last call wins.
 */
export function registerPreview(pattern: string, entry: PreviewRegistryEntry): void {
    previews.set(pattern, entry)
}

/** The full type wins over the group, and the group over `*`. */
export function getPreviewEntry(mimeType: string): PreviewRegistryEntry | undefined {
    const group = `${mimeType.split('/')[0]}/*`
    return previews.get(mimeType) ?? previews.get(group) ?? previews.get('*')
}

/** Gives the editor of a type for the page of a share. When two packages give the same type, the last call wins. */
export function registerShareEditor(mimeType: string, entry: ShareEditorEntry): void {
    shareEditors.set(mimeType, entry)
}

export function getShareEditor(mimeType: string): ShareEditorEntry | undefined {
    return shareEditors.get(mimeType)
}
