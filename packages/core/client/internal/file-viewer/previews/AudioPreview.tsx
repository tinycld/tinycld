import { getFileIconForMime } from '@tinycld/core/client/file-viewer/file-icons'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { useMediaPlace } from '@tinycld/core/client/internal/file-viewer/use-media-place'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Text, View } from 'react-native'

/** Only for the web. */
export function AudioPreview(props: PreviewProps) {
    const { displayName, mimeType } = props.source
    const { icon: Icon, color } = getFileIconForMime(mimeType)
    const iconColor = useThemeColor(color)
    const { keep, goBack } = useMediaPlace(props.source)
    return (
        <ViewerFile {...props}>
            {({ url, onLoad, onFail }) => (
                <View className="flex-1 items-center justify-center gap-6 p-8">
                    <Icon size={80} color={iconColor} />
                    <Text className="text-center text-xl font-semibold text-foreground">
                        {displayName}
                    </Text>
                    <audio
                        src={url}
                        controls
                        aria-label={displayName}
                        onLoadedMetadata={({ currentTarget }) => {
                            goBack(currentTarget)
                            onLoad()
                        }}
                        onError={({ currentTarget }) => {
                            keep(currentTarget)
                            onFail()
                        }}
                        style={{ width: '100%', maxWidth: 400 }}
                    >
                        <track kind="captions" />
                    </audio>
                </View>
            )}
        </ViewerFile>
    )
}
