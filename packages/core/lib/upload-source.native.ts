import type { UploadFile } from '@tinycld/core/lib/upload-file-types'
import { One } from 'one'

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

/**
 * The body of the request. The `fetch` of native cannot send a file from the disk (G20), so the full file goes into
 * memory. Each try reads it again, so that a wait between two tries holds no memory.
 */
export async function uploadBody(file: UploadFile): Promise<BodyInit> {
    return 'uri' in file ? new One.FileSystem.File(file.uri).bytes() : file
}
