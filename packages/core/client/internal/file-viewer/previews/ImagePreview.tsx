import { Image } from '@tinycld/core/client/components/Image'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { View } from 'react-native'

export function ImagePreview(props: PreviewProps) {
    const { source } = props
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <View className="flex-1 p-4">
                    <Image
                        url={url}
                        cacheKey={source.url === undefined ? source.fileId : undefined}
                        fit="contain"
                        className="flex-1"
                        accessibilityLabel={source.displayName}
                        onError={onFail}
                    />
                </View>
            )}
        </ViewerFile>
    )
}
