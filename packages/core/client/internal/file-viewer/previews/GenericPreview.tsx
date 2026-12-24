import { getFileIconForMime } from '@tinycld/core/client/file-viewer/file-icons'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DownloadButton } from '@tinycld/core/client/internal/file-viewer/DownloadButton'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { formatBytes } from '@tinycld/core/shared/lib/format-utils'
import { ScrollView, Text } from 'react-native'

export interface CardProps extends PreviewProps {
    /** Why the file does not show, when it is not only that core has no viewer for it. */
    reason?: string
}

/** The card for a file that has no viewer: its name, type and size, and the download. */
export function GenericPreview({ source, onDownload, reason }: CardProps) {
    const { icon: Icon, color } = getFileIconForMime(source.mimeType)
    const iconColor = useThemeColor(color)
    return (
        // A phone on its side is lower than the card. In a place that scrolls itself, the card has its full height
        <ScrollView
            className="flex-1"
            contentContainerClassName="grow items-center justify-center p-8"
            alwaysBounceVertical={false}
        >
            <Icon size={80} color={iconColor} />
            <Text className="mt-4 text-center text-xl font-semibold text-foreground">
                {source.displayName}
            </Text>
            <Text className="mt-1 mb-5 text-center text-sm text-muted-foreground">
                {[source.mimeType, formatBytes(source.size)].filter(Boolean).join(' · ')}
            </Text>
            <Reason text={reason} />
            <DownloadButton source={source} onDownload={onDownload} />
        </ScrollView>
    )
}

function Reason({ text }: { text?: string }) {
    if (text === undefined) return null
    return <Text className="mb-5 max-w-sm text-center text-sm text-foreground">{text}</Text>
}
