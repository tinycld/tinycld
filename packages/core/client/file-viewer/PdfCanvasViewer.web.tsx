import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import type { PdfPagesProps } from '@tinycld/core/client/internal/file-viewer/PdfPages'
import type { PdfCanvasViewerProps } from '@tinycld/core/client/internal/file-viewer/pdf-canvas-viewer-props'
import { useState } from 'react'
import { Text, View } from 'react-native'

const PdfPages = lazyPart<PdfPagesProps>(
    () => import('@tinycld/core/client/internal/file-viewer/PdfPages')
)

/**
 * The pages of a PDF, which scroll in the place that the parent gives. The library loads at the first use. On iOS and
 * Android it shows only a sentence, because the app has no PDF viewer there yet (G38).
 */
export function PdfCanvasViewer({ file, onFail }: PdfCanvasViewerProps) {
    // The file and not a flag, so another file gets its own try
    const [failed, setFailed] = useState<string | Blob | null>(null)
    if (failed === file && onFail === undefined) return <Failure />
    const fail = () => {
        setFailed(file)
        onFail?.()
    }
    return <PdfPages file={file} onFail={fail} />
}

function Failure() {
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Text accessibilityRole="alert" className="text-center text-foreground">
                Could not show this PDF.
            </Text>
        </View>
    )
}
