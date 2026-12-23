import { saveBytes } from '@tinycld/core/client/internal/lib/device-file'
import { isSafeFileName, safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { nameWithExtension } from '@tinycld/core/shared/lib/file-naming'

export interface SaveFileInput {
    bytes: Uint8Array<ArrayBuffer>
    /** With no path: each other name is an error of the caller. It gets the extension of `mimeType` when it has none. */
    fileName: string
    mimeType: string
}

/**
 * Gives bytes that the app has in memory to the user as a file: a download of the browser on web, the share sheet on
 * native. For a stored file, use `downloadFile`: it does not load the file into memory.
 *
 * It ends when the browser has the file, or when the share sheet closes, also after a cancel. It shows no message: it
 * rejects with a text for the user, and the mutation of the caller shows it.
 */
export async function saveFile({ bytes, fileName, mimeType }: SaveFileInput): Promise<void> {
    if (!isSafeFileName(fileName)) throw new Error('Unsafe file name')
    const name = safeFileName(nameWithExtension(fileName, mimeType))
    await saveBytes(bytes, name, mimeType)
}
