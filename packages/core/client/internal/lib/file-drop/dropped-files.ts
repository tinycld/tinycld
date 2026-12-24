// Nothing of React Native: the page of the native editor has this file too

/** One part of `DataTransfer.items`. */
export interface TransferItem {
    kind: string
    type: string
    getAsFile: () => File | null
    webkitGetAsEntry: () => { isDirectory: boolean; name: string } | null
}

/** The data of a drop or of a paste, as much as the code here reads. */
export interface Transfer {
    items: ArrayLike<TransferItem>
    getData: (type: string) => string
}

export interface DroppedFiles {
    /** With no folder: a browser gives a `File` for a folder too, and nothing can read it. */
    files: File[]
    hasFolder: boolean
    /** The names of files that the browser does not give, for the message. */
    unreadable: string[]
    /** Pictures of a copied text went away: the page cannot load them, and no file came for them. */
    hasLostPictures: boolean
}

export function droppedFiles({ items }: Pick<Transfer, 'items'>): DroppedFiles {
    // Some browsers give a text beside the files
    const dropped = Array.from(items).filter(({ kind }) => kind === 'file')
    const notFolders = dropped.filter(item => !item.webkitGetAsEntry()?.isDirectory)
    const files: File[] = []
    const unreadable: string[] = []
    for (const item of notFolders) {
        const file = item.getAsFile()
        if (file) files.push(file)
        else unreadable.push(item.webkitGetAsEntry()?.name || 'A file with no name')
    }
    const hasFolder = notFolders.length < dropped.length
    return { files, hasFolder, unreadable, hasLostPictures: false }
}

/** What nobody took, for the message. The page of the native editor sends it, so it has a maximum size. */
export interface NotAdded {
    /** The first ones only. */
    names: string[]
    /** Of all the files. */
    count: number
    hasFolder: boolean
    hasLostPictures: boolean
}

export const NAMES_SHOWN = 3
const NAME_CHARACTERS = 100
/** A character can have a length of 2, and a cut name ends with one more. */
export const MAX_NAME_LENGTH = 2 * NAME_CHARACTERS + 1

function shortName(name: string): string {
    const characters = Array.from(name)
    if (characters.length <= NAME_CHARACTERS) return name
    return `${characters.slice(0, NAME_CHARACTERS).join('')}…`
}

export function notAddedOf(dropped: DroppedFiles): NotAdded {
    const { files, hasFolder, unreadable, hasLostPictures } = dropped
    const names = [...files.map(({ name }) => name), ...unreadable]
    const first = names.slice(0, NAMES_SHOWN).map(shortName)
    return { names: first, count: names.length, hasFolder, hasLostPictures }
}
