import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'

/** What nobody took. Only the names: the page of the native editor cannot send a file. */
export interface NotAdded {
    files: { name: string }[]
    hasFolder: boolean
}

const NAMES_SHOWN = 3

const tell = (title: string, body: string) =>
    useToastStore.getState().addToast({ title, body, variant: 'warning', duration: 6000 })

export function tellNoFolders(): void {
    // An `.app` or an `.rtfd` of macOS looks like a file, and the browser gives a folder
    tell(
        'Folders cannot be added',
        'Some Mac files are folders too. Drop the files in the folder, or a ZIP file of it.'
    )
}

/** Tells the user which files of a drop or a paste are not added. It says nothing when there are none. */
export function tellNotAdded({ files, hasFolder }: NotAdded): void {
    if (hasFolder) tellNoFolders()
    if (files.length === 0) return
    const title =
        files.length === 1
            ? 'This file cannot be added here'
            : `${files.length} files cannot be added here`
    const first = files.slice(0, NAMES_SHOWN).map(({ name }) => name)
    const more = files.length - first.length
    tell(title, first.join(', ') + (more > 0 ? ` and ${more} more` : ''))
}
