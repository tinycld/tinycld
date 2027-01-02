import { newId } from '@ferrobase/client'
import type { LoadedFileNames } from '@tinycld/core/client/internal/file-viewer/preview-address'
import { downloadToFile } from '@tinycld/core/client/internal/lib/download-to-file'
import { codeOf, onDevice } from '@tinycld/core/client/internal/lib/on-device'
import { uploadFileFromUri } from '@tinycld/core/client/internal/lib/upload-source'
import { log } from '@tinycld/core/client/lib/logger'
import { untilAborted, wait } from '@tinycld/core/client/lib/server-fetch'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
import { One } from 'one'
import { AppState } from 'react-native'

type DiskFile = InstanceType<typeof One.FileSystem.File>
type DiskDirectory = InstanceType<typeof One.FileSystem.Directory>

/** Gives the bytes to the share sheet as a file. `name` is a safe file name. It ends when the sheet closes. */
export const saveBytes = (
    bytes: Uint8Array<ArrayBuffer>,
    name: string,
    _mimeType: string,
    signal: AbortSignal
): Promise<void> => handOver(name, signal, file => onDevice(() => file.write(bytes)))

/** Loads a file into a directory of the app, and gives it to the share sheet. It ends when the sheet closes. */
export const saveFromAddress = (
    address: () => Promise<string>,
    name: string,
    signal: AbortSignal
): Promise<void> => handOver(name, signal, file => downloadToFile(address, file, signal))

/** Loads a file to the disk for `use`, and deletes it when `use` ends or when a step fails. */
export async function withLoadedFile<T>(
    address: () => Promise<string>,
    { name, diskName, type }: LoadedFileNames,
    signal: AbortSignal,
    use: (file: UploadFile) => Promise<T>
): Promise<T> {
    const directory = await onDevice(makeDirectory)
    try {
        const file = await onDevice(() => createFile(directory, diskName))
        await downloadToFile(address, file, signal)
        return await use(await onDevice(() => uploadFileFromUri(file.uri, name, type)))
    } finally {
        deleteDirectory(directory)
    }
}

function createFile(directory: DiskDirectory, name: string): DiskFile {
    const file = new One.FileSystem.File(directory, name)
    file.create()
    return file
}

async function handOver(
    name: string,
    signal: AbortSignal,
    write: (file: DiskFile) => Promise<void>
): Promise<void> {
    const directory = await onDevice(makeDirectory)
    try {
        const file = await onDevice(() => createFile(directory, name))
        await write(file)
        await oneSheet(signal, () => share(file.uri, signal))
    } catch (error) {
        deleteDirectory(directory)
        throw error
    }
    keptUntil.set(directory.name, Date.now() + KEPT_MS)
}

// ---- The directories of the downloads

const PREFIX = 'tinycld-download-'

/** Another app can still copy the file after the sheet closed, for example when it sends it. Nothing tells the end. */
const KEPT_MS = 60 * 60 * 1000

/** The time until which each directory of this start of the app stays. It has no end while the app uses the directory. */
const keptUntil = new Map<string, number>()

/** For a directory of an earlier start of the app, the time in its name counts. */
const isLeftOver = (name: string, now: number): boolean =>
    now > (keptUntil.get(name) ?? Number(name.slice(PREFIX.length).split('-')[0]) + KEPT_MS)

/** One for each download, so that the file can keep its name. The next download deletes the old ones. */
function makeDirectory(): DiskDirectory {
    const { Directory, Paths } = One.FileSystem
    const { cache } = Paths
    const now = Date.now()
    for (const entry of cache.list()) {
        const isDownload = entry instanceof Directory && entry.name.startsWith(PREFIX)
        if (isDownload && isLeftOver(entry.name, now)) deleteDirectory(entry)
    }
    const directory = new Directory(cache, `${PREFIX}${now}-${newId()}`)
    directory.create()
    keptUntil.set(directory.name, Number.POSITIVE_INFINITY)
    return directory
}

/** A directory that stays is no failure of the download: the next one tries again. */
function deleteDirectory(directory: DiskDirectory): void {
    const { name } = directory
    try {
        directory.delete()
        keptUntil.delete(name)
    } catch (error) {
        keptUntil.set(name, 0)
        log.warn('core.device-file', 'an old download stays on the disk', { code: codeOf(error) })
    }
}

// ---- The share sheet

/** The system shows one sheet at a time, and One refuses a second one. */
const oneSheet = createWorkQueue(1)

const SHEET_TRIES = 10
const SHEET_PAUSE_MS = 300

async function share(uri: string, signal: AbortSignal): Promise<void> {
    for (let tries = 1; ; tries++) {
        await untilActive(signal)
        try {
            // A cancel is no failure
            await One.Share.share([{ type: 'file', value: uri }])
            return
        } catch (error) {
            // iOS shows no sheet while another one closes, such as the menu that has the button of the download
            const isBusy = codeOf(error) === 'E_SHARE_PRESENTATION'
            if (!isBusy || tries === SHEET_TRIES) await onDevice(() => Promise.reject(error))
        }
        await wait(SHEET_PAUSE_MS, signal)
    }
}

/** A long download can end while the user is in another app, and no sheet can open then. */
async function untilActive(signal: AbortSignal): Promise<void> {
    let stop = () => {}
    const active = new Promise<void>(resolve => {
        if (AppState.currentState === 'active') {
            resolve()
            return
        }
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'active') resolve()
        })
        stop = () => subscription.remove()
    })
    try {
        await untilAborted(active, signal)
    } finally {
        stop()
    }
}

// ---- The files that a viewer shows

/** One directory for all of them, so that the next start can delete what an ended app left. */
const VIEWED = 'tinycld-view'

const viewedDirectory = (): DiskDirectory => {
    const { Directory, Paths } = One.FileSystem
    return new Directory(Paths.cache, VIEWED)
}

/**
 * Loads a file to the disk and gives its address to `show`. The file stays until `signal` aborts, and also a failure
 * deletes it. Its name has nothing of the file or of the address.
 */
export async function showLoadedFile(
    address: () => Promise<string>,
    extension: string,
    signal: AbortSignal,
    show: (uri: string) => void
): Promise<void> {
    const file = await onDevice(() => {
        const directory = viewedDirectory()
        directory.create({ intermediates: true, idempotent: true })
        return createFile(directory, `${newId()}.${extension}`)
    })
    try {
        await downloadToFile(address, file, signal)
        if (signal.aborted) return
        show(file.uri)
        // Only the abort ends it
        await untilAborted(new Promise<never>(() => {}), signal).catch(() => {})
    } finally {
        deleteViewed(file)
    }
}

/** At the start of the app, before a viewer can open. */
export function removeViewedFiles(): void {
    try {
        const directory = viewedDirectory()
        if (directory.exists) deleteViewed(directory)
    } catch (error) {
        log.warn('core.device-file', 'the viewed files stay on the disk', { code: codeOf(error) })
    }
}

/** A file that stays is no failure of the viewer: the next start deletes it. */
function deleteViewed(entry: DiskFile | DiskDirectory): void {
    try {
        entry.delete()
    } catch (error) {
        log.warn('core.device-file', 'a viewed file stays on the disk', { code: codeOf(error) })
    }
}
