import { getFileIconForMime } from '@tinycld/core/client/file-viewer/file-icons'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { formatBytes } from '@tinycld/core/shared/lib/format-utils'
import { Download } from 'lucide-react-native'
import { Text, View } from 'react-native'

/** The card for a file that has no viewer: its name, type and size, and the download. */
export function GenericPreview({ source }: PreviewProps) {
    const { icon: Icon, color } = getFileIconForMime(source.mimeType)
    const iconColor = useThemeColor(color)
    const touchTarget = useTouchTarget()
    const { isDownloading, download } = useDownload(source)
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Icon size={80} color={iconColor} />
            <Text className="mt-4 text-center text-xl font-semibold text-foreground">
                {source.displayName}
            </Text>
            <Text className="mt-1 text-center text-sm text-muted-foreground">
                {[source.mimeType, formatBytes(source.size)].filter(Boolean).join(' · ')}
            </Text>
            <Button className={`mt-5 ${touchTarget}`} isDisabled={isDownloading} onPress={download}>
                <ButtonIcon as={Download} />
                <ButtonText>{isDownloading ? 'Downloading…' : 'Download'}</ButtonText>
            </Button>
        </View>
    )
}
