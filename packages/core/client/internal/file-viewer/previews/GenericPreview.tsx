import { getFileIconForMime } from '@tinycld/core/client/file-viewer/file-icons'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DownloadButton } from '@tinycld/core/client/internal/file-viewer/DownloadButton'
import { DOCUMENT_HELD_BACK } from '@tinycld/core/client/internal/file-viewer/document-hold'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { formatBytes } from '@tinycld/core/shared/lib/format-utils'
import { Text, View } from 'react-native'

/** The card for a file that has no viewer: its name, type and size, and the download. */
export function GenericPreview(props: PreviewProps) {
    return <Card {...props} />
}

/** The card for a document that core does not show on this platform yet. It says why. */
export function HeldBackPreview(props: PreviewProps) {
    return <Card {...props} reason={DOCUMENT_HELD_BACK} />
}

function Card({ source, onDownload, reason }: PreviewProps & { reason?: string }) {
    const { icon: Icon, color } = getFileIconForMime(source.mimeType)
    const iconColor = useThemeColor(color)
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Icon size={80} color={iconColor} />
            <Text className="mt-4 text-center text-xl font-semibold text-foreground">
                {source.displayName}
            </Text>
            <Text className="mt-1 mb-5 text-center text-sm text-muted-foreground">
                {[source.mimeType, formatBytes(source.size)].filter(Boolean).join(' · ')}
            </Text>
            <Reason text={reason} />
            <DownloadButton source={source} onDownload={onDownload} />
        </View>
    )
}

function Reason({ text }: { text?: string }) {
    if (text === undefined) return null
    return <Text className="mb-5 max-w-sm text-center text-sm text-foreground">{text}</Text>
}
