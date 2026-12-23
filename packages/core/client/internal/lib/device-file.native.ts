import { newId } from '@ferrobase/client'
import { type RestartLimit, withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import {
    refusalOf,
    ServerUnreachableError,
    untilAborted,
    wait,
} from '@tinycld/core/client/lib/server-fetch'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
import { One } from 'one'
import { AppState } from 'react-native'

type DiskFile = InstanceType<typeof One.FileSystem.File>
type DiskHandle = ReturnType<DiskFile['open']>
type DiskDirectory = InstanceType<typeof One.FileSystem.Directory>

/** Gives the bytes to the share sheet as a file. `name` is a safe file name. It ends when the sheet closes. */
export const saveBytes = (
    bytes: Uint8Array<ArrayBuffer>,
    name: string,
    _mimeType: string
): Promise<void> =>
    handOver(name, new AbortController().signal, file => onDevice(() => file.write(bytes)))

/**
 * Loads a file into a directory of the app, in parts, and gives it to the share sheet. It ends when the sheet closes. It
 * calls `address` for each part, because a signed address can end before a slow download does.
 */
export const saveFromAddress = (
    address: () => Promise<string>,
    name: string,
    signal: AbortSignal
): Promise<void> => handOver(name, signal, file => download(address, file, signal))

async function handOver(
    name: string,
    signal: AbortSignal,
    write: (file: DiskFile) => Promise<void>
): Promise<void> {
    const directory = await onDevice(makeDirectory)
    try {
        const file = await onDevice(() => {
            const made = new One.FileSystem.File(directory, name)
            made.create()
            return made
        })
        await write(file)
        await oneSheet(signal, () => share(file.uri, signal))
    } catch (error) {
        deleteDirectory(directory)
        throw error
    }
    keptUntil.set(directory.name, Date.now() + KEPT_MS)
}

/**
 * The message of an error of the device can have the path, which has the name of the file. So the log gets only its code,
 * and the user a text.
 */
async function onDevice<T>(work: () => T | Promise<T>): Promise<T> {
    try {
        return await work()
    } catch (error) {
        const code = codeOf(error)
        log.error('core.device-file', new Error('the device did not save a file'), { code })
        throw new UserError('The file could not be saved on this device.')
    }
}

const codeOf = (error: unknown): string =>
    isRecord(error) && typeof error.code === 'string' ? error.code : 'unknown'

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

// ---- The download

/** The time with no byte after which a download ends. The network client of Android has no limit of its own. */
const SILENCE_MS = 2 * 60 * 1000

/**
 * The `fetch` of One keeps in memory all that comes before the disk has it, and cannot slow the server down: on a fast
 * network, that was the full file. With one request for each part, it is one part.
 */
const PART_BYTES = 8 * 1024 * 1024

const download = (
    address: () => Promise<string>,
    file: DiskFile,
    signal: AbortSignal
): Promise<void> =>
    withTimeLimit(
        {
            ms: SILENCE_MS,
            signal,
            errorAtLimit: () => new UserError('The download took too long and was stopped.'),
        },
        async (cut, restart) => {
            const handle = await onDevice(() => file.open(One.FileSystem.FileMode.WriteOnly))
            try {
                await writeParts(address, handle, cut, restart)
            } finally {
                handle.close()
            }
        }
    )

async function writeParts(
    address: () => Promise<string>,
    handle: DiskHandle,
    signal: AbortSignal,
    restart: RestartLimit
): Promise<void> {
    let first: Part | undefined
    let written = 0
    while (first === undefined || written < first.size) {
        const url = await address()
        const headers = { Range: `bytes=${written}-${written + PART_BYTES - 1}` }
        const response = await answered(() => fetch(url, { headers, signal, credentials: 'omit' }))
        if (written === 0 && isEmptyFile(response)) return
        if (!response.ok) throw await refusalOf(response, NOT_AVAILABLE, textOfCode)
        // The route of a share link does not know ranges, and sends the full file
        if (written === 0 && response.status !== 206) {
            await writeBody(response, handle, restart)
            return
        }
        const part = partOf(response)
        first ??= part
        const isNext = part.start === written && part.end >= written
        if (!isNext || part.size !== first.size || part.tag !== first.tag) throw fileChanged()
        written += await writeBody(response, handle, restart)
        if (written !== part.end + 1) throw fileChanged()
    }
}

interface Part {
    start: number
    /** The last byte. */
    end: number
    /** Of the full file. */
    size: number
    tag: string | null
}

function partOf(response: Response): Part {
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')
    if (range === null) throw fileChanged()
    const [start, end, size] = range.slice(1).map(Number)
    return { start, end, size, tag: response.headers.get('ETag') }
}

/** No range is in an empty file, so the server refuses each one. */
const isEmptyFile = (response: Response): boolean =>
    response.status === 416 && response.headers.get('Content-Range') === 'bytes */0'

const fileChanged = () => new UserError('The file changed during the download. Try again.')

const NOT_AVAILABLE = 'This file is not available.'

/** The texts of the server for these are for a developer. */
const textOfCode = (code: string): string | undefined =>
    ['not_found', 'url_expired', 'invalid_signature'].includes(code) ? NOT_AVAILABLE : undefined

/** With no text of the network client, which can have the address: who has the address can read the file. */
async function answered<T>(work: () => Promise<T>): Promise<T> {
    try {
        return await work()
    } catch {
        throw new ServerUnreachableError('the download got no answer, or was cut')
    }
}

/** Gives the number of bytes. */
async function writeBody(
    response: Response,
    handle: DiskHandle,
    restart: RestartLimit
): Promise<number> {
    const reader = response.body?.getReader()
    // An empty answer
    if (reader === undefined) return 0
    let written = 0
    try {
        for (;;) {
            const { done, value } = await answered(() => reader.read())
            if (done) return written
            restart()
            await onDevice(() => handle.writeBytes(value))
            written += value.length
        }
    } finally {
        // Without it, the network client still loads the rest after a failure of the disk
        reader.cancel().catch(() => {})
    }
}

// ---- The share sheet

/** The system shows one sheet at a time, and One refuses a second one. */
const oneSheet = createWorkQueue(1)

const SHEET_TRIES = 10
const SHEET_PAUSE_MS = 300

async function share(uri: string, signal: AbortSignal): Promise<void> {
    for (let tries = 1; ; tries++) {
        await untilAborted(untilActive(), signal)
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
function untilActive(): Promise<void> {
    if (AppState.currentState === 'active') return Promise.resolve()
    return new Promise(resolve => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') return
            subscription.remove()
            resolve()
        })
    })
}
