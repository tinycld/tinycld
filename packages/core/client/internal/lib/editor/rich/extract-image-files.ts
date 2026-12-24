// Pure helpers extracting image File objects from drop / paste events, kept
// outside the editor hook so they unit-test under node without the
// Tiptap/ProseMirror DOM stack. Duck-typed event shapes for the same reason;
// real DOM events satisfy them implicitly.

export interface DragEventLike {
    dataTransfer: {
        files?: ArrayLike<File> | null
    } | null
}

export interface ClipboardEventLike {
    clipboardData: {
        items?: ArrayLike<DataTransferItemLike> | null
    } | null
}

export interface DataTransferItemLike {
    kind: string
    type: string
    getAsFile: () => File | null
}

export interface DragOverEventLike {
    dataTransfer: {
        types: readonly string[]
        items?: ArrayLike<DataTransferItemLike> | null
    } | null
}

/** An empty type, or the one that Firefox gives for each file during a drag. */
const UNKNOWN_TYPES = ['', 'application/x-moz-file']

/**
 * A drag of files that the editor will not take, so a zone around it can. During a drag, a browser gives no files, only
 * their types. When it does not give a type, the file can be an image, and the editor keeps the drag.
 */
export function isDragOfOtherFiles(event: DragOverEventLike, takesImages: boolean): boolean {
    const { types = [], items } = event.dataTransfer ?? {}
    // The editor takes the text of a drag that has files too
    if (!types.includes('Files') || types.some(type => type.startsWith('text/'))) return false
    if (!takesImages) return true
    const files = Array.from(items ?? []).filter(({ kind }) => kind === 'file')
    const canBeImage = files.some(
        ({ type }) => type.startsWith('image/') || UNKNOWN_TYPES.includes(type)
    )
    return files.length > 0 && !canBeImage
}

export function extractImageFilesFromDrop(event: DragEventLike): File[] {
    const files = event.dataTransfer?.files
    if (files == null) return []
    const out: File[] = []
    for (let i = 0; i < files.length; i++) {
        const file = files[i]
        if (file == null) continue
        if (!file.type.startsWith('image/')) continue
        out.push(file)
    }
    return out
}

export function extractImageFilesFromPaste(event: ClipboardEventLike): File[] {
    const items = event.clipboardData?.items
    if (items == null) return []
    const files: File[] = []
    for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item == null) continue
        if (item.kind !== 'file') continue
        if (!item.type.startsWith('image/')) continue
        const file = item.getAsFile()
        if (file != null) files.push(file)
    }
    return files
}
