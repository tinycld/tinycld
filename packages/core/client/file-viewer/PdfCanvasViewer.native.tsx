import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { DevicePdfPages } from '@tinycld/core/client/internal/file-viewer/DevicePdfPages'
import type { PdfCanvasViewerProps } from '@tinycld/core/client/internal/file-viewer/pdf-canvas-viewer-props'
import { usePdfFile } from '@tinycld/core/client/internal/file-viewer/use-pdf-file'
import { Text, View } from 'react-native'

export function PdfCanvasViewer(props: PdfCanvasViewerProps) {
    // Another file starts anew: with no password and no failure of the one before
    const key = typeof props.file === 'string' ? props.file : 'bytes'
    return <DevicePdf key={key} {...props} />
}

function DevicePdf({ file, onFail, onPasswordCancel, onUnreadable }: PdfCanvasViewerProps) {
    const { path, sentence } = usePdfFile(file, { onFail, onUnreadable })
    if (sentence !== null) return <Sentence text={sentence} />
    if (path === null) return <LoadingState />
    return (
        <DevicePdfPages
            path={path}
            onPasswordCancel={onPasswordCancel}
            onUnreadable={onUnreadable}
        />
    )
}

function Sentence({ text }: { text: string }) {
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Text accessibilityRole="alert" className="text-center text-foreground">
                {text}
            </Text>
        </View>
    )
}
