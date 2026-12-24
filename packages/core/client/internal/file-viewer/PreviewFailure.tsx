import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DownloadButton } from '@tinycld/core/client/internal/file-viewer/DownloadButton'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Ref, useEffect, useRef } from 'react'
import { Platform, Text, View, type ViewInstance } from 'react-native'

interface PreviewFailureProps extends Pick<PreviewProps, 'source' | 'onDownload'> {
    message?: string
    /** For a failure that comes from a press: the button that had the focus is gone. */
    isRetryFocused?: boolean
    onRetry: () => void
}

/** In the place of a viewer that could not show its file. */
export function PreviewFailure({
    message = 'Could not show this file.',
    isRetryFocused = false,
    onRetry,
    ...file
}: PreviewFailureProps) {
    const touchTarget = useTouchTarget()
    const retryButton = useRef<ViewInstance>(null)
    useEffect(() => {
        // On native, `focus` gives a view the focus of a keyboard, and nobody lost it there
        if (isRetryFocused && Platform.OS === 'web') retryButton.current?.focus()
    }, [isRetryFocused])
    return (
        <View className="flex-1 items-center justify-center gap-5 p-8">
            <Text accessibilityRole="alert" className="text-center text-base text-foreground">
                {message}
            </Text>
            <View className="flex-row flex-wrap justify-center gap-3">
                <Button
                    // The type of the library says that the ref gets the props, and it gets the view
                    ref={retryButton as unknown as Ref<never>}
                    variant="outline"
                    className={touchTarget}
                    onPress={onRetry}
                >
                    <ButtonText>Try again</ButtonText>
                </Button>
                <DownloadButton {...file} />
            </View>
        </View>
    )
}
