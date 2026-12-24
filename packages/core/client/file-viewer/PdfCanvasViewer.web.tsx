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
export function PdfCanvasViewer(props: PdfCanvasViewerProps) {
    const { file } = props
    // A number as the key, because a `Blob` can be no key
    const [shown, setShown] = useState({ file, number: 0 })
    if (shown.file !== file) setShown({ file, number: shown.number + 1 })
    return <OnePdf key={shown.number} {...props} />
}

/** One file. Another file mounts it again. */
function OnePdf({ file, onFail, onPasswordCancel }: PdfCanvasViewerProps) {
    const [message, setMessage] = useState<string | null>(null)
    if (message !== null) return <Message text={message} />
    return (
        <PdfPages
            file={file}
            onFail={onFail ?? (() => setMessage('Could not show this PDF.'))}
            onPasswordCancel={onPasswordCancel ?? (() => setMessage('This PDF needs a password.'))}
        />
    )
}

function Message({ text }: { text: string }) {
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Text accessibilityRole="alert" className="text-center text-foreground">
                {text}
            </Text>
        </View>
    )
}
