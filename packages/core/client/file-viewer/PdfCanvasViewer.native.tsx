import type { PdfCanvasViewerProps } from '@tinycld/core/client/internal/file-viewer/pdf-canvas-viewer-props'
import { Text, View } from 'react-native'

/** The app has no PDF viewer on a phone yet (G38). The preview of a file shows its card with the download instead. */
export function PdfCanvasViewer(_: PdfCanvasViewerProps) {
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Text className="text-center text-foreground">
                The app cannot show a PDF on this device yet. Download the file to open it.
            </Text>
        </View>
    )
}
