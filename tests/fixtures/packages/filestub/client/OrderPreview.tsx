import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { fetchRenderedHtml, useRenderedHtml } from '@tinycld/core/client/file-viewer/rendered-html'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { printHtml } from '@tinycld/core/client/lib/print/print-html'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { renderPrintEnvelope } from '@tinycld/core/shared/lib/print/render-print-envelope'
import { ScrollView, Text } from 'react-native'

const OPTIONS = { images: 'embed' }

/** The document that the route of this package makes of the file, and its print. */
export default function OrderPreview({ source }: PreviewProps) {
    const { data, error } = useRenderedHtml(source, OPTIONS)
    const serverFetch = useServerFetch()
    const print = useMutation({
        mutationFn: async () => {
            const { html } = await fetchRenderedHtml(serverFetch, source, OPTIONS)
            await printHtml(renderPrintEnvelope(html, '', source.displayName))
        },
    })
    if (error) return <Text className="p-4 text-foreground">{errorToString(error)}</Text>
    if (data === undefined) return <LoadingState />
    return (
        <ScrollView className="flex-1">
            <Button onPress={() => print.mutate()}>
                <ButtonText>Print the order</ButtonText>
            </Button>
            <Text testID="print-status">{print.status}</Text>
            <HtmlSurface html={data.html} css="" ariaLabel={source.displayName} />
        </ScrollView>
    )
}
