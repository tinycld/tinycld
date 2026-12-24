import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { useMediaPlace } from '@tinycld/core/client/internal/file-viewer/use-media-place'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { View } from 'react-native'

/** Only for the web: One has no video player for Android. */
export function VideoPreview(props: PreviewProps) {
    const { keep, goBack } = useMediaPlace(props.source)
    return (
        <ViewerFile {...props}>
            {({ url, onLoad, onFail }) => (
                <View className="flex-1 items-center justify-center">
                    <video
                        src={url}
                        controls
                        playsInline
                        aria-label={props.source.displayName}
                        onLoadedMetadata={({ currentTarget }) => {
                            goBack(currentTarget)
                            onLoad()
                        }}
                        onError={({ currentTarget }) => {
                            keep(currentTarget)
                            onFail()
                        }}
                        style={{ maxWidth: '100%', maxHeight: '100%' }}
                    >
                        <track kind="captions" />
                    </video>
                </View>
            )}
        </ViewerFile>
    )
}
