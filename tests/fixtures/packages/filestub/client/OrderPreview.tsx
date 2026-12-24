import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { useRenderedHtml } from '@tinycld/core/client/file-viewer/rendered-html'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { ScrollView, Text } from 'react-native'

/** The document that the route of this package makes of the file. */
export default function OrderPreview({ source }: PreviewProps) {
    const { data, error } = useRenderedHtml(source)
    if (error) return <Text className="p-4 text-foreground">{errorToString(error)}</Text>
    if (data === undefined) return <LoadingState />
    return (
        <ScrollView className="flex-1">
            <HtmlSurface html={data.html} css="" ariaLabel={source.displayName} />
        </ScrollView>
    )
}
