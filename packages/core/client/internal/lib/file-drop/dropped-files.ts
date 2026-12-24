// Nothing of React Native: the page of the native editor has this file too

/** One part of `DataTransfer.items`. */
export interface TransferItem {
    kind: string
    type: string
    getAsFile: () => File | null
    webkitGetAsEntry: () => { isDirectory: boolean } | null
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
}

export function droppedFiles({ items }: Pick<Transfer, 'items'>): DroppedFiles {
    const dropped = Array.from(items)
    const notFolders = dropped.filter(item => !item.webkitGetAsEntry()?.isDirectory)
    return {
        // Null for a text, which some browsers give beside the files
        files: notFolders.map(item => item.getAsFile()).filter(file => file !== null),
        hasFolder: notFolders.length < dropped.length,
    }
}
