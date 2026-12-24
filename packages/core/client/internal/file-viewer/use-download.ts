import { downloadFile } from '@tinycld/core/client/file-viewer/download'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { useState } from 'react'

/** The download of a file for a button: a press while one runs starts no second one. */
export function useDownload(source: FilePreviewSource) {
    const [isDownloading, setDownloading] = useState(false)
    const download = async () => {
        if (isDownloading) return
        setDownloading(true)
        // It never rejects, and shows a failure itself
        await downloadFile(source)
        setDownloading(false)
    }
    return { isDownloading, download }
}
