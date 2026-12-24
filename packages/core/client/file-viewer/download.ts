import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { saveFromAddress } from '@tinycld/core/client/internal/lib/device-file'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { whileSignedIn } from '@tinycld/core/client/internal/lib/while-signed-in'
import { currentDb } from '@tinycld/core/client/lib/data'
import { errorToString, logDefect } from '@tinycld/core/client/lib/errors'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { nameWithExtension } from '@tinycld/core/shared/lib/file-naming'

/**
 * Gives a file to the user: a download of the browser on web, the share sheet on native. It ends when the browser has the
 * address, or when the share sheet closes, also after a cancel.
 *
 * It never rejects. It shows a failure itself, one time, so the caller shows none. On web, the browser shows a failure of
 * the download itself, and it takes the name in the answer of the server: the name at the upload, not `displayName`.
 */
export const downloadFile = (source: FilePreviewSource): Promise<void> =>
    tellFailure(signal => {
        const address = async () => source.url ?? signedAddress(source.fileId)
        return saveFromAddress(address, nameOnDisk(source.displayName, source.mimeType), signal)
    })

/**
 * `downloadFile` for an address that needs no sign-in. On native it must be a full one. A function asks for the address: it
 * runs one time for the download, also when native loads the file in parts, and its failure shows as that of the download.
 */
export function downloadFromUrl(
    url: string | (() => Promise<string>),
    name: string,
    mimeType: string
): Promise<void> {
    let asked: Promise<string> | undefined
    const address = () => {
        asked ??= typeof url === 'string' ? Promise.resolve(url) : url()
        return asked
    }
    return tellFailure(signal => saveFromAddress(address, nameOnDisk(name, mimeType), signal))
}

async function signedAddress(id: string): Promise<string> {
    const db = currentDb()
    if (db === null) throw new UserError('Sign in to download this file.')
    const { url } = await filesOf(db).fileUrl(id)
    return url
}

/** The title of a record can have a `/`, and its parts before it are not a path. */
const nameOnDisk = (name: string, mimeType: string): string =>
    safeFileName(nameWithExtension(safeFileName(name.replace(/[/\\]/g, '_')), mimeType))

async function tellFailure(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    try {
        await whileSignedIn(work)
    } catch (error) {
        const operation = 'download a file'
        logDefect(operation, error)
        showErrorNotice({
            title: 'Could not download the file',
            body: errorToString(error),
            operation,
        })
    }
}
