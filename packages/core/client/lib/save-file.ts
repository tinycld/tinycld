import { saveBytes } from '@tinycld/core/client/internal/lib/device-file'
import { whileSignedIn } from '@tinycld/core/client/internal/lib/while-signed-in'
import { namesOneFile, safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { nameWithExtension } from '@tinycld/core/shared/lib/file-naming'

export interface SaveFileInput {
    bytes: Uint8Array<ArrayBuffer>
    /**
     * A path, `.`, `..` and an empty name are errors of the caller. Each other name is cleaned: a long one is cut, and a
     * control character goes away. It gets the extension of `mimeType` when it has no known one.
     */
    fileName: string
    mimeType: string
}

/**
 * Gives bytes that the app has in memory to the user as a file: a download of the browser on web, the share sheet on
 * native. For a stored file, use `downloadFile`: it does not load the file into memory.
 *
 * It ends when the browser has the file, or when the share sheet closes, also after a cancel, and at the end of the
 * session. It shows no message: it rejects with a text for the user, and the mutation of the caller shows it.
 */
export async function saveFile({ bytes, fileName, mimeType }: SaveFileInput): Promise<void> {
    if (!namesOneFile(fileName)) throw new Error('Unsafe file name')
    const name = safeFileName(nameWithExtension(safeFileName(fileName), mimeType))
    await whileSignedIn(signal => saveBytes(bytes, name, mimeType, signal))
}
