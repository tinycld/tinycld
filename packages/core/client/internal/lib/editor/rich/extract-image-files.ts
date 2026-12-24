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

/**
 * True when the user moves a part of the text. A browser gives a file for an image in it. The page can miss the end of a
 * drag, so `view.dragging` alone does not tell.
 */
export const isDragOfText = (view: { dragging: unknown }, data: Transfer | null) =>
    view.dragging !== null && (data?.getData('text/html').includes('data-pm-slice') ?? false)

/** For a drop, ProseMirror takes the event when there is one of these. */
export const hasText = (data: Transfer) =>
    ['text/plain', 'text/html', 'text/uri-list'].some(type => data.getData(type) !== '')

// A value in quotes can have a ">"
const PICTURE_TAG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const LOCAL_SOURCE = /\ssrc\s*=\s*["']?(file:[^"'>\s]*)/i

/** Office programs give the address of a picture on the disk of the user, and a page cannot load that. */
export const withoutLocalPictures = (html: string) =>
    html.replace(PICTURE_TAG, tag => (LOCAL_SOURCE.test(tag) ? '' : tag))

const lastPartOf = (path: string) => path.split(/[/\\]/).at(-1) ?? ''

const localPicturesOf = (html: string) =>
    (html.match(PICTURE_TAG) ?? [])
        .map(tag => LOCAL_SOURCE.exec(tag)?.[1])
        .filter(source => source !== undefined)
        .map(lastPartOf)

/** A line that is only the name of one of the files, or an absolute path to it. */
function isNameOfFile(line: string, names: (string | undefined)[]): boolean {
    if (/^file:\/\//i.test(line)) return true
    const isPath = /^(?:\/|\\\\|[a-z]:[\\/])/i.test(line)
    return names.includes((isPath ? lastPartOf(line) : line).normalize())
}

/** A file manager gives the names of the files as a text: that is "none". A browser gives the address of an image. */
function textBeside(data: Transfer, { content }: Slice): 'none' | 'address' | 'text' {
    if (data.getData('text/html') !== '') {
        // `trim` also removes the space of `&nbsp;`
        return content.textBetween(0, content.size, ' ').trim() === '' ? 'none' : 'text'
    }
    const plain = data.getData('text/plain') || data.getData('text/uri-list')
    const lines = plain
        .split(/[\r\n]+/)
        .map(line => line.trim())
        .filter(line => line !== '')
    if (lines.length > 0 && lines.every(line => /^https?:\S+$/i.test(line))) return 'address'
    // Also those of the folders
    const names = Array.from(data.items).map(item =>
        (item.getAsFile() ?? item.webkitGetAsEntry())?.name.normalize()
    )
    return lines.every(line => isNameOfFile(line, names)) ? 'none' : 'text'
}

/** The pictures in the content that a browser can load. */
function countPictures({ content }: Slice): number {
    let count = 0
    content.descendants(({ type, attrs }) => {
        if (type.name === 'image' && /^https?:/i.test(String(attrs.src))) count += 1
    })
    return count
}

interface FileShare {
    /** For the editor. */
    images: File[]
    /** What the editor does not take. Never an image that is also in the content. */
    rest: DroppedFiles
    /** The editor puts what is beside the files in its text, as with no files. */
    keepsContent: boolean
}

/**
 * Shares the files of a drop or a paste. `slice` is what the editor made of the data beside them. Null with no files. A
 * file that is no image is always in `rest`. The images:
 *
 * | Beside the images                                     | Images                  | Content           |
 * |-------------------------------------------------------|-------------------------|-------------------|
 * | nothing, or the names of the files                    | editor                  | none              |
 * | no text, and an address or not more pictures          | editor                  | dropped: the same |
 * | as many pictures as images, or more                   | dropped: in the content | kept              |
 * | HTML with a text, one image, and no picture on a disk | dropped: shows the text | kept              |
 * | each other text or picture                            | editor                  | kept              |
 *
 * The first row that fits counts. An editor that takes no images has "rest" for "editor", and it skips the second row.
 */
export function shareFiles(data: Transfer, slice: Slice, takesImages: boolean): FileShare | null {
    const dropped = droppedFiles(data)
    const images = dropped.files.filter(isImage)
    const html = data.getData('text/html')
    const localPictures = localPicturesOf(html)
    // The files are the first ones of these, and nobody has the others
    const unreadable = [...dropped.unreadable, ...localPictures.slice(images.length)]
    if (dropped.files.length + unreadable.length === 0 && !dropped.hasFolder) return null

    const text = textBeside(data, slice)
    const pictures = html === '' ? 0 : countPictures(slice)
    const takesPlace =
        takesImages && images.length > 0 && text !== 'text' && images.length >= pictures
    const showsText =
        html !== '' && text === 'text' && images.length === 1 && localPictures.length === 0
    const isInContent = !takesPlace && (images.length <= pictures || showsText)

    const isLeft = (file: File) => !isImage(file) || (!takesImages && !isInContent)
    return {
        images: takesImages && !isInContent ? images : [],
        rest: { ...dropped, files: dropped.files.filter(isLeft), unreadable },
        keepsContent: !takesPlace && (text !== 'none' || pictures > 0),
    }
}
