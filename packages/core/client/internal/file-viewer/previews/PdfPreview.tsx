import { PdfCanvasViewer } from '@tinycld/core/client/file-viewer/PdfCanvasViewer'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { useState } from 'react'

export function PdfPreview(props: PreviewProps) {
    const file = fileKeyOf(props.source)
    // Not `onFail`: `ViewerFile` would get a new address, and the user would see the question again
    const [stopped, setStopped] = useState<{ file: string; message: string } | null>(null)
    if (stopped?.file === file) {
        return (
            <PreviewFailure
                {...props}
                message={stopped.message}
                isRetryFocused
                onRetry={() => setStopped(null)}
            />
        )
    }
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <PdfCanvasViewer
                    file={url}
                    onFail={onFail}
                    onPasswordCancel={() =>
                        setStopped({ file, message: 'This PDF needs a password.' })
                    }
                    // A new address does not help, so no `onFail`
                    onUnreadable={message => setStopped({ file, message })}
                />
            )}
        </ViewerFile>
    )
}
