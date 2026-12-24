import { SurfaceFailure } from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Ref, useEffect, useRef } from 'react'
import { Platform, View, type ViewInstance } from 'react-native'

/** The toolbar of the viewer has the download, and a page of a package must give one. */
const DOCUMENT_SILENT =
    Platform.OS === 'web'
        ? 'This document cannot be shown here. Download it.'
        : 'This document cannot be shown here. Download it, or open it in a browser.'

interface SilentDocumentProps {
    /** On web, for a document whose place had the focus: what had it is gone. */
    isRetryFocused?: boolean
    onRetry: () => void
}

/** In the place of a document that said nothing. The cause can be a short loss of the network. */
export function SilentDocument({ isRetryFocused = false, onRetry }: SilentDocumentProps) {
    const touchTarget = useTouchTarget()
    const retryButton = useRef<ViewInstance>(null)
    useEffect(() => {
        if (isRetryFocused) retryButton.current?.focus()
    }, [isRetryFocused])
    return (
        <View className="w-full items-start">
            <View className="w-full">
                <SurfaceFailure text={DOCUMENT_SILENT} />
            </View>
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={retryButton as unknown as Ref<never>}
                variant="outline"
                className={`m-4 ${touchTarget}`}
                onPress={onRetry}
            >
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}
