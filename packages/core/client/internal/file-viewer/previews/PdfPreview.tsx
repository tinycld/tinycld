import { PdfCanvasViewer } from '@tinycld/core/client/file-viewer/PdfCanvasViewer'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { useState } from 'react'

export function PdfPreview(props: PreviewProps) {
    const file = fileKeyOf(props.source)
    // Not `onFail`: `ViewerFile` would get a new address, and the user would see the question again
    const [cancelledFor, setCancelledFor] = useState<string | null>(null)
    if (cancelledFor === file) {
        return (
            <PreviewFailure
                {...props}
                message="This PDF needs a password."
                isRetryFocused
                onRetry={() => setCancelledFor(null)}
            />
        )
    }
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <PdfCanvasViewer
                    file={url}
                    onFail={onFail}
                    onPasswordCancel={() => setCancelledFor(file)}
                />
            )}
        </ViewerFile>
    )
}
