// What the editor does with the files of a drop or a paste. Nothing of React Native and no DOM of the editor: the page of
// the native editor has this file too.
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

/**
 * An address on the disk of the user, in the memory of a page, or in a mail. None of them stays: a `blob:` address of
 * Safari can load, but only until the page closes.
 */
const LOCAL_SOURCE = /^(?:file|blob|cid):/i

/** The document loads nothing and runs nothing. */
function readLocalPictures(html: string) {
    const page = new DOMParser().parseFromString(html, 'text/html')
    const pictures = Array.from(page.querySelectorAll('img')).filter(picture =>
        LOCAL_SOURCE.test(picture.getAttribute('src')?.trim() ?? '')
    )
    return { page, pictures }
}

/** For a paste and a drop only: to open an old text must never change it. Other HTML comes back as it was. */
export function withoutLocalPictures(html: string): string {
    const { page, pictures } = readLocalPictures(html)
    if (pictures.length === 0) return html
    for (const picture of pictures) picture.remove()
    // The head has the style sheet of an office program, and ProseMirror reads it
    return page.head.innerHTML + page.body.innerHTML
}

const lastPartOf = (path: string) => path.split(/[/\\]/).at(-1) ?? ''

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
 * Shares the files of a drop or a paste. `slice` is what the editor made of the data beside them. Null when there is
 * nothing to share and nothing to tell. A file that is no image is always in `rest`. For the images, the first rule that
 * fits:
 *
 * 1. One image beside HTML with a text is a picture of that text, from an office program. It goes away.
 * 2. The content has a web picture for each image. With no text, an editor with images takes the files in place of the
 *    content. Else the content stays, and the files go away.
 * 3. The editor gets the images, or `rest` when it takes none. The content stays, but not the names of the files, and not
 *    the address or the web picture of an image that the editor took.
 */
export function shareFiles(data: Transfer, slice: Slice, takesImages: boolean): FileShare | null {
    const dropped = droppedFiles(data)
    const images = dropped.files.filter(isImage)
    const html = data.getData('text/html')
    const localPictures = html === '' ? 0 : readLocalPictures(html).pictures.length
    const hasFiles = dropped.files.length + dropped.unreadable.length > 0 || dropped.hasFolder
    if (!hasFiles && localPictures === 0) return null

    const text = textBeside(data, slice)
    const pictures = html === '' ? 0 : countPictures(slice)
    const showsText = html !== '' && text === 'text' && images.length === 1
    const takesPlace =
        takesImages && images.length > 0 && text !== 'text' && images.length >= pictures
    const goesAway = showsText || (!takesPlace && images.length <= pictures)

    const left = goesAway ? [] : images
    const others = dropped.files.filter(file => !isImage(file))
    return {
        images: takesImages ? left : [],
        rest: {
            ...dropped,
            files: takesImages ? others : [...left, ...others],
            hasLostPictures: localPictures > left.length,
        },
        keepsContent: !takesPlace && (text !== 'none' || pictures > 0),
    }
}
