import { MissingImages } from '@tinycld/core/client/internal/file-viewer/MissingImages'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'

/** As `HtmlSurface.tsx`, in a web view. */
export function HtmlSurface(props: HtmlSurfaceProps) {
    const { page, height, isCut, isMissingImages, onMessage } = useHtmlSurface(props)
    const source = useMemo(() => ({ html: page }), [page])
    // The system ends the process of a view to get memory back. The view is then empty, and only a new one shows a page.
    const [boot, setBoot] = useState(0)
    const onLost = () => setBoot(last => last + 1)
    return (
        <View className="w-full">
            <MissingImages isVisible={isMissingImages} />
            <WebView<object>
                key={boot}
                accessibilityLabel={props.ariaLabel}
                source={source}
                onMessage={({ nativeEvent }) => onMessage(parsed(nativeEvent.data))}
                // Not a list of addresses: the library gives each other one to the device, with no question to us
                originWhitelist={ANY}
                // Only the document itself. A pressed link comes as a message.
                onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
                onOpenWindow={openNothing}
                onContentProcessDidTerminate={onLost}
                onRenderProcessGone={onLost}
                scrollEnabled={isCut}
                style={{ width: '100%', height }}
                automaticallyAdjustContentInsets={false}
                allowFileAccess={false}
                domStorageEnabled={false}
                geolocationEnabled={false}
                incognito
                webviewDebuggingEnabled={__DEV__}
            />
        </View>
    )
}

const ANY = ['*']

// With no handler, Android opens the address in a view of its own
const openNothing = () => {}

function parsed(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}
