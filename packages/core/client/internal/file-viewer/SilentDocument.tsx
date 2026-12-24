import { SurfaceNotice } from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { View } from 'react-native'

/** The toolbar of the viewer has the download, and a page of a package must give one. */
const DOCUMENT_SILENT = 'This document cannot be shown here. Download it, or open it in a browser.'

/** In the place of a document that said nothing. The cause can be a short loss of the network. */
export function SilentDocument({ onRetry }: { onRetry: () => void }) {
    const touchTarget = useTouchTarget()
    return (
        <View className="w-full items-start">
            <View className="w-full">
                <SurfaceNotice isVisible text={DOCUMENT_SILENT} />
            </View>
            <Button variant="outline" className={`m-4 ${touchTarget}`} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}
