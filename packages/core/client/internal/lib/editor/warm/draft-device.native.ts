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

/** Only the code: the message of the device can have the path of the file or the name of the entry. */
const warn = (message: string, error: unknown) =>
    log.warn('core.editor.draft', message, { code: codeOf(error) })

/** A file that stays is no failure of the caller: the next start tries again, when no entry names the file. */
function deleteFile(file: DiskFile): void {
    try {
        if (file.exists) file.delete()
    } catch (error) {
        warn('the file of a removed text stays on the disk', error)
    }
}

/** The names of the files that cannot be read. Each write reads all files, and the log needs one line for each. */
const unreadable = new Set<string>()

/**
 * Each value is in a file of its own, and `One.Storage` has only the name of the file. `One.Storage` appends to one file,
 * so a removed value would stay in it, also after a sign-out.
 *
 * The calls of the disk are the synchronous ones: a write ends in the call in which the app goes to the background, and
 * no write can end after a sign-out.
 */
export const openDraftDevice = (): KeyValues => ({
    keys: () => One.Storage.getAllKeys(),
    /** A file that cannot be read is no value, so that it does not stop the other drafts. The next start removes it. */
    getItem(key) {
        const file = fileOf(key)
        try {
            return file?.exists ? file.textSync() : null
        } catch (error) {
            if (file && !unreadable.has(file.name)) {
                unreadable.add(file.name)
                warn('the file of a text that is not saved cannot be read', error)
            }
            return null
        }
    },
    /**
     * A key keeps its file, so the index has nothing to write for a newer text. `writeSync` replaces the file in one step:
     * a stop of the app during a write leaves the text of before. In One 2.24.0, iOS writes with `.atomic`
     * (`write(data:to:append:)` of `HybridOneFileSystem.swift`), and Android renames a temporary file
     * (`OneAtomicWrite.kt`).
     */
    setItem(key, value) {
        const directory = folder()
        directory.create({ intermediates: true, idempotent: true })
        const before = fileOf(key)
        if (before) {
            before.writeSync(value)
            return
        }
        const file = new One.FileSystem.File(directory, `${newId()}.json`)
        try {
            file.writeSync(value)
            One.Storage.setItem(key, file.name)
        } catch (error) {
            deleteFile(file)
            throw error
        }
    },
    /**
     * The text goes away also when the index cannot remove its entry, which needs space on the disk. An entry with no file
     * is no draft, and the next start removes it.
     */
    removeItem(key) {
        const file = fileOf(key)
        if (file) deleteFile(file)
        try {
            One.Storage.removeItem(key)
        } catch (error) {
            warn('the name of a removed text stays in the index', error)
        }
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
        warn('the files of removed texts were not looked at', error)
    }
}
