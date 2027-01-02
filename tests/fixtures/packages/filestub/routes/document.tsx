import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { printHtml } from '@tinycld/core/client/lib/print/print-html'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { renderPrintEnvelope } from '@tinycld/core/shared/lib/print/render-print-envelope'
import { useState } from 'react'
import { ScrollView, Text } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** Shows and prints the fragment and the CSS of its two fields. */
export default function RenderedHtmlPage() {
    const [html, setHtml] = useState('')
    const [css, setCss] = useState('')
    const [imagesAtOnce, setImagesAtOnce] = useState('')
    const [loadsAgain, setLoadsAgain] = useState(0)
    const [told, setTold] = useState<string[]>([])
    const print = useMutation({
        mutationFn: () => printHtml(renderPrintEnvelope(html, css, 'Report <1>')),
    })
    return (
        <ScrollView className="flex-1" testID="page">
            <textarea aria-label="CSS" value={css} onChange={event => setCss(event.target.value)} />
            <textarea
                aria-label="HTML"
                value={html}
                onChange={event => setHtml(event.target.value)}
            />
            <input
                aria-label="Images at once"
                value={imagesAtOnce}
                onChange={event => setImagesAtOnce(event.target.value)}
            />
            <Button onPress={() => print.mutate()}>
                <ButtonText>Print</ButtonText>
            </Button>
            <Text testID="print-status">{print.status}</Text>
            <HtmlSurface
                html={html}
                css={css}
                ariaLabel="Document"
                imagesAtOnce={Number(imagesAtOnce) || undefined}
                onLoadAgain={() => setLoadsAgain(count => count + 1)}
                onShown={state => setTold(all => [...all, state])}
            />
            <Text testID="loads-again">{loadsAgain}</Text>
            <Text testID="shown">{told.join(' ')}</Text>
        </ScrollView>
    )
}
