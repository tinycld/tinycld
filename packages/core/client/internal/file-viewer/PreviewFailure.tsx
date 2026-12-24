import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DownloadButton } from '@tinycld/core/client/internal/file-viewer/DownloadButton'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface PreviewFailureProps extends Pick<PreviewProps, 'source' | 'onDownload'> {
    message?: string
    onRetry: () => void
}

/** In the place of a viewer that could not show its file. */
export function PreviewFailure({
    message = 'Could not show this file.',
    onRetry,
    ...file
}: PreviewFailureProps) {
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-1 items-center justify-center gap-5 p-8">
            <Text accessibilityRole="alert" className="text-center text-base text-foreground">
                {message}
            </Text>
            <View className="flex-row flex-wrap justify-center gap-3">
                <Button variant="outline" className={touchTarget} onPress={onRetry}>
                    <ButtonText>Try again</ButtonText>
                </Button>
                <DownloadButton {...file} />
            </View>
        </View>
    )
}
