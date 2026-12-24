import { downloadFile } from '@tinycld/core/client/file-viewer/download'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

/**
 * The files whose download runs. In a store and not in a button: the toolbar and the card have a button for the same
 * file, and the next file has the same buttons.
 */
const useRunning = create<{ files: ReadonlySet<string> }>()(() => ({ files: new Set() }))
resetOnUserChange(useRunning)

function mark(key: string, isRunning: boolean): void {
    const files = new Set(useRunning.getState().files)
    if (isRunning) files.add(key)
    else files.delete(key)
    useRunning.setState({ files })
}

/**
 * The download of a file for a button. A press while a download of the same file runs starts no second one. `onDownload`
 * takes the place of the download of core.
 */
export function useDownload(source: FilePreviewSource, onDownload?: () => void | Promise<void>) {
    const key = fileKeyOf(source)
    const isDownloading = useRunning(({ files }) => files.has(key))
    const download = async () => {
        // Not `isDownloading`: two presses can come before the next render
        if (useRunning.getState().files.has(key)) return
        mark(key, true)
        try {
            // `downloadFile` never rejects, and shows a failure itself
            await (onDownload ? onDownload() : downloadFile(source))
        } catch (error) {
            // Not the error itself: its text can have the address or the name of the file
            const type = error instanceof Error ? error.name : typeof error
            log.error('core.preview.download', new Error('The download of the caller failed'), {
                error: type,
            })
        } finally {
            mark(key, false)
        }
    }
    return { isDownloading, download }
}
