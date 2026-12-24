import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { proofOf, useMediaPlace } from '@tinycld/core/client/internal/file-viewer/use-media-place'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { View } from 'react-native'

/** Only for the web: One has no video player for Android. */
export function VideoPreview(props: PreviewProps) {
    const { keep, goBack } = useMediaPlace(props.source)
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <View className="flex-1 items-center justify-center">
                    <video
                        src={url}
                        controls
                        playsInline
                        aria-label={props.source.displayName}
                        onLoadedMetadata={({ currentTarget }) => goBack(currentTarget)}
                        onError={({ currentTarget }) => {
                            keep(currentTarget)
                            onFail(proofOf(currentTarget))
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
