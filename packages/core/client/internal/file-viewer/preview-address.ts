import { currentDb } from '@tinycld/core/client/lib/data'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { nameWithExtension } from '@tinycld/core/shared/lib/file-naming'

/** The file that `withLoadedFile` of `device-file` makes. */
export interface LoadedFileNames {
    /** The name for the user. It can have a `/`, so it is never part of a path. */
    name: string
    /** A safe file name for the disk of a phone. */
    diskName: string
    type: string
}

/** A signed address of a stored file. With nobody signed in, it fails with `signInText`. */
export async function signedAddress(id: string, signInText: string): Promise<string> {
    const db = currentDb()
    if (db === null) throw new UserError(signInText)
    const { url } = await filesOf(db).fileUrl(id)
    return url
}

/** The title of a record can have a `/`, and its parts before it are not a path. */
export const nameOnDisk = (name: string, mimeType: string): string =>
    safeFileName(nameWithExtension(safeFileName(name.replace(/[/\\]/g, '_')), mimeType))
