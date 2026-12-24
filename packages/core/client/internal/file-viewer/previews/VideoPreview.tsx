import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { View } from 'react-native'

/** Only for the web: One has no video player for Android. */
export function VideoPreview(props: PreviewProps) {
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <View className="flex-1 items-center justify-center">
                    <video
                        src={url}
                        controls
                        playsInline
                        aria-label={props.source.displayName}
                        onError={onFail}
                        style={{ maxWidth: '100%', maxHeight: '100%' }}
                    >
                        <track kind="captions" />
                    </video>
                </View>
            )}
        </ViewerFile>
    )
}
