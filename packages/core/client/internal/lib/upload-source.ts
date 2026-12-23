import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'

// Web: a picker, a drop and generated content already give a `File` or a `Blob`.

const asBlob = (file: UploadFile) => {
    if (file instanceof Blob) return file
    throw new Error('A file with a URI works on native only')
}

/** For native. A shared component can import it, but must not call it on web. */
export function uploadFileFromUri(_uri: string, _name: string, _type: string): UploadFile {
    throw new Error('uploadFileFromUri is for only native: a picker on web gives a File')
}

/** A URI that shows the file, for a preview. Release it with `URL.revokeObjectURL`. */
export const uploadFileUri = (file: UploadFile): string => URL.createObjectURL(asBlob(file))

/**
 * For native, as `uploadFileFromUri`. On web the page policy of the server refuses a `fetch` of a `blob:` URI, so keep
 * the `Blob` of an image that the app made, and make a `File` from it.
 */
export async function uploadFileFromLocalUri(
    _uri: string,
    _name: string,
    _type: string
): Promise<UploadFile> {
    throw new Error('uploadFileFromLocalUri is for only native: on web, make a File from the Blob')
}

/**
 * The server takes 8 uploads of one user at a time. Two tabs of the app then fit, and a third one gets a refusal, which
 * `uploadFile` handles.
 */
export const MAX_PARALLEL_UPLOADS = 4

/**
 * The server ends an upload after 30 s with no data, so after this time with no step the upload is lost. It is not a
 * limit on the full time: a file of many GB on a slow line takes hours.
 */
const MAX_MS_WITH_NO_PROGRESS = 2 * 60 * 1000

/** The time that a try can take from its start, or from its last progress. */
export const uploadTimeLimit = (_size: number): number => MAX_MS_WITH_NO_PROGRESS

/** For native, where a file must fit into memory. A browser sends it from the disk, so only the server has a limit. */
export function checkUploadSize(_file: UploadFile): void {}

/**
 * The body of the request. It rejects when the file cannot be read: the user deleted it after the choice, or dropped a
 * directory. The error of the request itself looks like a server that cannot be reached.
 */
export async function uploadBody(file: UploadFile, _signal: AbortSignal): Promise<Blob> {
    const blob = asBlob(file)
    await blob.slice(0, 1).arrayBuffer()
    return blob
}
