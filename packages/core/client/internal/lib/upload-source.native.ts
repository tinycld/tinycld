import { FerrobaseError } from '@ferrobase/client'
import type { LocalFile, UploadFile } from '@tinycld/core/client/lib/upload-file-types'
import { One } from 'one'
import { Platform } from 'react-native'

/**
 * A file on the disk: the result of a picker, or a download in the cache. `name` and `type` are the ones that the user
 * knows, because the path of a picked photo has a random name.
 */
export function uploadFileFromUri(uri: string, name: string, type: string): UploadFile {
    const { size } = new One.FileSystem.File(uri)
    return { uri, name, type, size }
}

/** A URI that shows the file, for a preview. */
export function uploadFileUri(file: UploadFile): string {
    if ('uri' in file) return file.uri
    throw new Error('Only a file of uploadFileFromUri has a URI on native')
}

/** The file behind a URI that the app itself made, such as an image that it made smaller. */
export const uploadFileFromLocalUri = async (
    uri: string,
    name: string,
    type: string
): Promise<UploadFile> => uploadFileFromUri(uri, name, type)

// The `fetch` of native cannot send a file from the disk, so the full file goes into memory. The system ends an app that
// takes too much of it, and no `catch` sees that. These three limits go away with G20.

/** Each upload holds its file in memory, and the memory is the one of the device. */
export const MAX_PARALLEL_UPLOADS = 1

/**
 * `fetch` copies the file into the Java heap. With a heap of 192 MB, two uploads of 50 MB at the same time went out, and
 * two of 80 MB ended the app.
 */
const MAX_ANDROID_MB = 50

/** No larger file was measured: with 201 MB, on a simulator, the app used almost 1 GB. No real phone was tested. */
const MAX_IOS_MB = 200

/** Refuses a file that the device cannot send, before anything reads it. */
export function checkUploadSize(file: UploadFile): void {
    const limit = Platform.OS === 'android' ? MAX_ANDROID_MB : MAX_IOS_MB
    if (file.size <= limit * 1024 * 1024) return
    const text = `This file is too large for this device. The limit is ${limit} MB.`
    throw new FerrobaseError('too_large', text)
}

/**
 * The slowest line that an upload can use: 32 KB in a second, as on a bad mobile network. `MIN_MS` is for all that does
 * not depend on the size: a renewal of the token (up to 1 minute), and the waits for a read-only server (30 s).
 */
const SLOWEST_BYTES_PER_MS = (32 * 1024) / 1000
const MIN_MS = 2 * 60 * 1000

/**
 * The time that a try can take: 29 minutes for 50 MB. Native gives no progress (G20), so it is for the full try. Without
 * it, one upload with no answer stops all others: the network client of Android has no time limit of its own. A second
 * send of the body in the same try has no extra time.
 */
export const uploadTimeLimit = (size: number): number => MIN_MS + size / SLOWEST_BYTES_PER_MS

/**
 * The body of the request: the full file. Each try of an upload reads it again, so the wait after a 429 holds no memory.
 * The wait for a server that is read-only does hold it, because `serverFetchOf` sends the same body again.
 */
export async function uploadBody(file: UploadFile, signal: AbortSignal): Promise<BodyInit> {
    return 'uri' in file ? readFile(file, signal) : file
}

const CHUNK_BYTES = 1024 * 1024

/** Not `File.bytes()`: on Android it keeps two copies of the full file in the Java heap. */
async function readFile(
    { uri, size }: LocalFile,
    signal: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = new Uint8Array(size)
    const handle = new One.FileSystem.File(uri).open(One.FileSystem.FileMode.ReadOnly)
    try {
        for (let offset = 0; offset < size; ) {
            const chunk = await handle.readBytes(Math.min(CHUNK_BYTES, size - offset))
            // The next upload waits until this one ends
            if (signal.aborted) throw new Error('The upload was cancelled')
            if (chunk.length === 0) throw new Error('The file is shorter than before')
            bytes.set(chunk, offset)
            offset += chunk.length
        }
        const rest = await handle.readBytes(1)
        if (rest.length > 0) throw new Error('The file is longer than before')
    } finally {
        handle.close()
    }
    return bytes
}
