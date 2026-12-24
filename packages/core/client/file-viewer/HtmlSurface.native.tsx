import { MissingImages } from '@tinycld/core/client/internal/file-viewer/MissingImages'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useMemo } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'

/** As `HtmlSurface.tsx`, in a web view. */
export function HtmlSurface(props: HtmlSurfaceProps) {
    const { page, height, isCut, isMissingImages, onMessage } = useHtmlSurface(props)
    const source = useMemo(() => ({ html: page }), [page])
    return (
        <View className="w-full">
            <MissingImages isVisible={isMissingImages} />
            <WebView<object>
                accessibilityLabel={props.ariaLabel}
                source={source}
                onMessage={({ nativeEvent }) => onMessage(parsed(nativeEvent.data))}
                // Not a list of addresses: the library gives each other one to the device, with no question to us
                originWhitelist={ANY}
                // Only the document itself. A pressed link comes as a message.
                onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
                onOpenWindow={openNothing}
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
