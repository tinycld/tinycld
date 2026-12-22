import { FerrobaseError } from '@ferrobase/client'
import type { LocalFile, UploadFile } from '@tinycld/core/lib/upload-file-types'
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

// `fetch` copies the file into the Java heap. Android ends the app when that is full, and no `catch` sees it. With a heap of
// 192 MB, two uploads of 50 MB at the same time went out, and two of 80 MB ended the app. It goes away with G20.
const MAX_ANDROID_MB = 50

/**
 * The body of the request. The `fetch` of native cannot send a file from the disk (G20), so the full file goes into
 * memory. Each try reads it again, so that a wait between two tries holds no memory.
 */
export async function uploadBody(file: UploadFile): Promise<BodyInit> {
    if (Platform.OS === 'android' && file.size > MAX_ANDROID_MB * 1024 * 1024) {
        const text = `This file is too large for this device. The limit is ${MAX_ANDROID_MB} MB.`
        throw new FerrobaseError('too_large', text)
    }
    return 'uri' in file ? readFile(file) : file
}

const CHUNK_BYTES = 1024 * 1024

/** Not `File.bytes()`: on Android it keeps two copies of the full file in the Java heap. */
async function readFile({ uri, size }: LocalFile): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = new Uint8Array(size)
    const handle = new One.FileSystem.File(uri).open(One.FileSystem.FileMode.ReadOnly)
    try {
        for (let offset = 0; offset < size; ) {
            const chunk = await handle.readBytes(Math.min(CHUNK_BYTES, size - offset))
            if (chunk.length === 0) throw new Error('The file is shorter than before')
            bytes.set(chunk, offset)
            offset += chunk.length
        }
    } finally {
        handle.close()
    }
    return bytes
}
