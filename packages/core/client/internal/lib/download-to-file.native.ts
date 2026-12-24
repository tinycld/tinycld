// All of the download of a file on a phone is here, so that a native download of Ferrobase can replace it (G94).
import { codeOf, onDevice } from '@tinycld/core/client/internal/lib/on-device'
import { type RestartLimit, withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { log } from '@tinycld/core/client/lib/logger'
import { refusalOf, ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { One } from 'one'
import { Platform } from 'react-native'

type DiskFile = InstanceType<typeof One.FileSystem.File>
type DiskHandle = ReturnType<DiskFile['open']>

/** The time with no byte after which a download ends. The network client of Android has no limit of its own. */
const SILENCE_MS = 2 * 60 * 1000

/**
 * The `fetch` of One keeps in memory all that comes before the disk has it, and cannot slow the server down: on a fast
 * network, that was the full file. With one request for each part, it is one part.
 */
const PART_BYTES = 8 * 1024 * 1024

/**
 * Loads a file to the disk, in parts. It calls `address` for each part, because a signed address can end before a slow
 * download does. After a failure, a part of the file can be on the disk.
 */
export async function downloadToFile(
    address: () => Promise<string>,
    file: DiskFile,
    signal: AbortSignal
): Promise<void> {
    const errorAtLimit = () => new UserError('The download took too long and was stopped.')
    const handle = await onDevice(() => file.open(One.FileSystem.FileMode.WriteOnly))
    // The close is not in the limited work: at the limit that work still runs, and the caller deletes the file
    try {
        await withTimeLimit({ ms: SILENCE_MS, signal, errorAtLimit }, (cut, restart) =>
            writeParts(address, handle, cut, restart)
        )
    } catch (error) {
        closeAfterFailure(handle)
        throw error
    }
    // The last bytes can go to the disk only now
    await onDevice(() => handle.close())
}

/** The user gets the first error, so a second one is only for the log. */
function closeAfterFailure(handle: DiskHandle): void {
    try {
        handle.close()
    } catch (error) {
        const code = codeOf(error)
        log.warn('core.device-file', 'the file of a failed download did not close', { code })
    }
}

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
        try {
            if (written === 0 && isEmptyFile(response)) return
            if (!response.ok) throw await refusalOf(response, NOT_AVAILABLE, textOfCode)
            if (isStillCompressed(response)) throw notReadable()
            // The route of a share link does not know ranges, and sends the full file
            if (written === 0 && response.status !== 206) {
                await writeFullAnswer(response, handle, restart)
                return
            }
            const part = partOf(response)
            if (needsCollection() && engine.gc === undefined && part.size > SAFE_BYTES) {
                throw tooLarge()
            }
            const bytes = part.end + 1 - part.start
            const isAsked = part.start === written && bytes > 0 && bytes <= PART_BYTES
            if (!isAsked || (first && !isSameFile(part, first))) throw fileChanged()
            first ??= part
            written += await writeBody(response, handle, restart, { bytes, error: fileChanged })
            if (written !== part.end + 1) throw fileChanged()
        } finally {
            dropBody(response)
        }
    }
}

/** Without it, the network client goes on to load the rest of an answer that nobody reads. */
function dropBody({ body }: Response): void {
    // The reader of a locked one does it
    if (body && !body.locked) body.cancel().catch(() => {})
}

/**
 * On Android, no collection helps in one large answer: the app ended after 17 MB. So it refuses a file over `SAFE_BYTES`
 * until the route of a share link knows ranges (G63).
 */
async function writeFullAnswer(
    response: Response,
    handle: DiskHandle,
    restart: RestartLimit
): Promise<void> {
    const bytes = needsCollection() ? SAFE_BYTES : Number.POSITIVE_INFINITY
    if (Number(response.headers.get('Content-Length')) > bytes) throw tooLarge()
    const written = await writeBody(response, handle, restart, { bytes, error: tooLarge })
    if (written !== (sizeOf(response) ?? written)) throw cutOff()
}

/** The number of bytes that the answer promises. Null when it does not say it, and for a compressed one. */
function sizeOf({ headers }: Response): number | null {
    const length = headers.get('Content-Length')
    return length === null || headers.has('Content-Encoding') ? null : Number(length)
}

/**
 * The network client of Android removes `Content-Encoding` when it decodes an answer. So with the header, the bytes are
 * not those of the file. That of iOS decodes too, and keeps the header.
 */
const isStillCompressed = ({ headers }: Response): boolean =>
    Platform.OS === 'android' && headers.has('Content-Encoding')

const notReadable = () =>
    new UserError('The server sent this file in a form that the app cannot read.')

interface Part {
    start: number
    /** The last byte. */
    end: number
    /** Of the full file. */
    size: number
    tag: string | null
    modified: string | null
}

/** With no `ETag` and no `Last-Modified`, nothing shows that two parts are of one file. */
const isSameFile = (part: Part, first: Part): boolean =>
    part.size === first.size &&
    part.tag === first.tag &&
    part.modified === first.modified &&
    (part.tag ?? part.modified) !== null

function partOf(response: Response): Part {
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')
    if (range === null) throw fileChanged()
    const [start, end, size] = range.slice(1).map(Number)
    const { headers } = response
    return { start, end, size, tag: headers.get('ETag'), modified: headers.get('Last-Modified') }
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
        throw cutOff()
    }
}

const cutOff = () => new ServerUnreachableError('the download got no answer, or was cut')

interface BodyLimit {
    bytes: number
    /** For a body with more bytes. None of the bytes above the limit goes to the disk. */
    error: () => UserError
}

/** Gives the number of bytes. */
async function writeBody(
    response: Response,
    handle: DiskHandle,
    restart: RestartLimit,
    limit: BodyLimit
): Promise<number> {
    const reader = response.body?.getReader()
    // An empty answer
    if (reader === undefined) return 0
    let written = 0
    try {
        for (;;) {
            const { done, value } = await answered(() => reader.read())
            if (done) return written
            if (written + value.length > limit.bytes) throw limit.error()
            restart()
            await onDevice(() => handle.writeBytes(value))
            written += value.length
        }
    } finally {
        // Without it, the network client still loads the rest after a failure of the disk
        reader.cancel().catch(() => {})
        if (needsCollection()) engine.gc?.()
    }
}

// ---- The memory of Android

/**
 * G94: on Android, each chunk of `fetch` is in a space of 64 MB for the full app, until the JS engine collects it. The
 * engine sees no reason to do that in a download, and with no space left the app ends: no `catch` in JS gets that error.
 * So a download collects after each part. iOS does not need it: 600 MB raised its memory by 49 MB.
 */
const needsCollection = () => Platform.OS === 'android'

/** Hermes has `gc` in a debug and in a release build. With an engine that has none, only a small file is safe. */
const engine = globalThis as { gc?: () => void }

/** A file of 600 MB in parts of this size worked. */
const SAFE_BYTES = PART_BYTES

const tooLarge = () =>
    new UserError('This file is too large to download on this device. Open it on a computer.')
