import { useDb } from '@tinycld/core/client/lib/data-context'
import { type Files, filesOf } from '@tinycld/core/client/lib/upload-file'

/**
 * The upload of a file and the URL of a stored one, as the user of the screen. After a change of the user both reject
 * with the code `other_user`, also for a mutation that began before the change. It works only below `DataProvider`.
 *
 *     const { uploadFile } = useFiles()
 *     const { id } = await uploadFile(file, { onProgress, signal })
 */
export function useFiles(): Files {
    const db = useDb()
    if (db === null) throw new Error('useFiles needs a DataProvider above it')
    return filesOf(db)
}
