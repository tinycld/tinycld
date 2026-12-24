import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { Download } from 'lucide-react-native'

/** The download in the body of the preview, for a file that does not show. */
export function DownloadButton({
    source,
    onDownload,
}: Pick<PreviewProps, 'source' | 'onDownload'>) {
    const touchTarget = useTouchTarget()
    const { isDownloading, download } = useDownload(source, onDownload)
    return (
        <Button className={touchTarget} isDisabled={isDownloading} onPress={download}>
            <ButtonIcon as={Download} />
            <ButtonText>{isDownloading ? 'Downloading…' : 'Download'}</ButtonText>
        </Button>
    )
}
