import { PdfCanvasViewer } from '@tinycld/core/client/file-viewer/PdfCanvasViewer'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'

export function PdfPreview(props: PreviewProps) {
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => <PdfCanvasViewer file={url} onFail={onFail} />}
        </ViewerFile>
    )
}
