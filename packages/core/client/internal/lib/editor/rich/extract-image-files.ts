// What the editor does with the files of a drop or a paste. Nothing of React Native and no DOM of the editor: the page of
// the native editor has this file too, and a unit test needs no browser.
import {
    type DroppedFiles,
    droppedFiles,
    type Transfer,
} from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import type { Slice } from '@tiptap/pm/model'

interface DragOverEventLike {
    dataTransfer: {
        types: readonly string[]
        items?: ArrayLike<{ kind: string; type: string }> | null
    } | null
}

/** An empty type, or the one that Firefox gives for each file during a drag. */
const UNKNOWN_TYPES = ['', 'application/x-moz-file']

const isImage = ({ type }: { type: string }) => type.startsWith('image/')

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
    const canBeImage = files.some(file => isImage(file) || UNKNOWN_TYPES.includes(file.type))
    return files.length > 0 && !canBeImage
}

/** A line of a text that only names one of the files, with or without its path. */
function isNameOfFile(line: string, names: (string | undefined)[]): boolean {
    if (/^file:/i.test(line)) return true
    return names.includes(line.split(/[/\\]/).at(-1)?.normalize())
}

/**
 * What the data has beside its files. A file manager also gives the names of the files as a text: that is nothing. A
 * browser gives an image also as HTML or as an address: that is a picture. An office program gives a picture of a text.
 */
function besideFiles(data: Transfer, { content, size }: Slice): 'nothing' | 'picture' | 'text' {
    if (size === 0) return 'nothing'
    if (data.getData('text/html')) {
        const text = content.textBetween(0, content.size, ' ')
        return text.trim() === '' ? 'picture' : 'text'
    }
    const plain = data.getData('text/plain') || data.getData('text/uri-list')
    const lines = plain
        .split(/[\r\n]+/)
        .map(line => line.trim())
        .filter(line => line !== '')
    // Also those of the folders
    const names = Array.from(data.items).map(item => item.getAsFile()?.name.normalize())
    if (lines.every(line => isNameOfFile(line, names))) return 'nothing'
    return lines.every(line => /^https?:\S+$/i.test(line)) ? 'picture' : 'text'
}

interface FileShare {
    /** For the editor. */
    images: File[]
    /** What the editor does not take. Never an image that is also in the content. */
    rest: DroppedFiles
    /** The editor puts what is beside the files in its text, as with no files. */
    keepsContent: boolean
}

/** Shares the files of a drop or a paste. `slice` is what the editor made of the data beside them. Null with no files. */
export function shareFiles(data: Transfer, slice: Slice, takesImages: boolean): FileShare | null {
    const { files, hasFolder } = droppedFiles(data)
    if (files.length === 0 && !hasFolder) return null
    const beside = besideFiles(data, slice)
    const images = takesImages && beside !== 'text' ? files.filter(isImage) : []
    const keepsContent = images.length === 0 && beside !== 'nothing'
    const hasImages = images.length > 0 || keepsContent
    const rest = hasImages ? files.filter(file => !isImage(file)) : files
    return { images, rest: { files: rest, hasFolder }, keepsContent }
}
