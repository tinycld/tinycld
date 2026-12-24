import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import type { NotAdded } from './dropped-files'

const tell = (title: string, body?: string) =>
    useToastStore.getState().addToast({ title, body, variant: 'warning', duration: 6000 })

function tellNoFolders(): void {
    // An `.app` or an `.rtfd` of macOS looks like a file, and the browser gives a folder
    tell(
        'Folders cannot be added',
        'Some Mac files are folders too. Drop the files in the folder, or a ZIP file of it.'
    )
}

/** Tells the user which files of a drop or a paste are not added. It says nothing when there are none. */
export function tellNotAdded({ names, count, hasFolder, hasLostPictures }: NotAdded): void {
    if (hasFolder) tellNoFolders()
    // No names: the user copied a text and no files
    if (hasLostPictures) tell('The pictures in the copied text cannot be added here.')
    if (count === 0) return
    const title =
        count === 1 ? 'This file cannot be added here' : `${count} files cannot be added here`
    const more = count - names.length
    tell(title, names.join(', ') + (more > 0 ? ` and ${more} more` : ''))
}
