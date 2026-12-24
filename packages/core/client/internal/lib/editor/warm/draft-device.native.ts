// All that holds the text of a draft on native is here, so that the secure store of Ferrobase can replace it (G104).
import { newId } from '@ferrobase/client'
import { codeOf } from '@tinycld/core/client/internal/lib/on-device'
import { log } from '@tinycld/core/client/lib/logger'
import { One } from 'one'
import type { KeyValues } from './draft-storage'

type DiskFile = InstanceType<typeof One.FileSystem.File>

const FOLDER = 'tinycld-drafts'
/** An entry of the index is the name of a file, which tells nothing of the draft. */
const FILE_NAME = /^[\w-]+\.json$/
/** The entries of `One.Storage` that are of the drafts. */
const KEYS = 'tinycld_draft'

/** In a place that only the app can read. Not `Paths.cache`, which the system can empty, and not the documents. */
const folder = () =>
    new One.FileSystem.Directory(One.FileSystem.getDirectories().applicationSupport, FOLDER)

function fileOf(key: string): DiskFile | null {
    const name = One.Storage.getItem(key)
    return name !== null && FILE_NAME.test(name) ? new One.FileSystem.File(folder(), name) : null
}

/** A file that stays is no failure of the caller: nothing names it any more, and the next start tries again. */
function deleteFile(file: DiskFile): void {
    try {
        if (file.exists) file.delete()
    } catch (error) {
        const code = codeOf(error)
        log.warn('core.editor.draft', 'the file of a removed text stays on the disk', { code })
    }
}

/**
 * Each value is in a file of its own, and `One.Storage` has only the name of the file. `One.Storage` appends to one file,
 * so a removed value would stay in it, also after a sign-out.
 *
 * The calls of the disk are the synchronous ones: a write ends in the call in which the app goes to the background, and
 * no write can end after a sign-out.
 */
export const openDraftDevice = (): KeyValues => ({
    keys: () => One.Storage.getAllKeys(),
    getItem(key) {
        const file = fileOf(key)
        return file?.exists ? file.textSync() : null
    },
    /** First the new file, then the index, then the old file: a stop at each point leaves one good text. */
    setItem(key, value) {
        const directory = folder()
        directory.create({ intermediates: true, idempotent: true })
        const before = fileOf(key)
        const file = new One.FileSystem.File(directory, `${newId()}.json`)
        try {
            file.writeSync(value)
            One.Storage.setItem(key, file.name)
        } catch (error) {
            deleteFile(file)
            throw error
        }
        if (before) deleteFile(before)
    },
    /** First the index: a text that the user dropped must not come back when the delete fails. */
    removeItem(key) {
        const file = fileOf(key)
        One.Storage.removeItem(key)
        if (file) deleteFile(file)
    },
})

/** For the start of the app: deletes each file that no entry names. The app stopped before the end of a write or delete. */
export function removeLostTexts(): void {
    try {
        const directory = folder()
        if (!directory.exists) return
        const keys = One.Storage.getAllKeys().filter(key => key.startsWith(KEYS))
        const named = new Set(keys.map(key => One.Storage.getItem(key)))
        for (const entry of directory.list()) {
            if (entry instanceof One.FileSystem.File && !named.has(entry.name)) deleteFile(entry)
        }
    } catch (error) {
        const code = codeOf(error)
        log.warn('core.editor.draft', 'the files of removed texts were not looked at', { code })
    }
}
