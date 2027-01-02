import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import {
    nameOnDisk,
    signedAddress,
} from '@tinycld/core/client/internal/file-viewer/preview-address'
import { withLoadedFile } from '@tinycld/core/client/internal/lib/device-file'
import { NOT_AVAILABLE } from '@tinycld/core/client/internal/lib/download-answer'
import { whileOpen } from '@tinycld/core/client/internal/lib/while-open'
import { currentDb } from '@tinycld/core/client/lib/data'
import { untilAborted } from '@tinycld/core/client/lib/server-fetch'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'
import { UserError } from '@tinycld/core/client/lib/user-error'

/**
 * Loads the file of a preview, and gives it to `use`, for example to upload a copy of it:
 *
 *     await withPreviewFile(source, { signal }, (file, cut) => files.uploadFile(file, { signal: cut }))
 *
 * The file is only for the time of `use`: on native it is on the disk, and core deletes it when `use` ends, and also
 * after a failure or an abort. Its name and type are those of the source.
 *
 * It works for each source. A source with `url` or `renewUrl` needs no sign-in. On Android, a file of more than 8 MB
 * whose address sends no ranges, as that of a share link, is refused (G63).
 *
 * The signal of `use` aborts with `signal`, and at the end of the session: give it to the upload. An abort and the end of
 * the session reject as in `uploadFile`. A failed download rejects with a `ServerUnreachableError`, or an error whose
 * message is a text for the user. An error of `use` comes as it is. It shows no message: the caller shows it.
 */
export function withPreviewFile<T>(
    source: FilePreviewSource,
    { signal }: { signal?: AbortSignal },
    use: (file: UploadFile, signal: AbortSignal) => Promise<T>
): Promise<T> {
    const { displayName, mimeType } = source
    const names = { name: displayName, diskName: nameOnDisk(displayName, mimeType), type: mimeType }
    return whileOpen(currentDb(), signal, cut => {
        // After an abort, nothing asks for an address: `renewUrl` can count a download
        const address = () =>
            cut.aborted ? Promise.reject(cut.reason) : untilAborted(addressOf(source), cut)
        return withLoadedFile(address, names, cut, file => use(file, cut))
    })
}

/** An address can end after some time, so it is asked for again for each part. */
async function addressOf({ url, renewUrl, fileId }: FilePreviewSource): Promise<string> {
    if (renewUrl === undefined) return url ?? signedAddress(fileId, 'Sign in to use this file.')
    // One failed renewal does not say that the file is gone: the server says that for `url`
    const address = (await renewUrl()) ?? url
    if (address === undefined) throw new UserError(NOT_AVAILABLE)
    return address
}
