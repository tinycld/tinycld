import {
    DOCUMENT_FAILED,
    IMAGES_MISSING,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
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
    // A document can also be the cause itself, and then each new view would end too.
    const [last, setLost] = useState({ page, count: 0 })
    const lost = last.page === page ? last.count : 0
    const onLost = () => setLost({ page, count: lost + 1 })
    if (lost >= MAX_LOST) return <SurfaceNotice isVisible text={DOCUMENT_FAILED} />
    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <WebView<object>
                key={lost}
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
                // For Android, where the `ScrollView` around it takes the gesture
                nestedScrollEnabled={isCut}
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

/** The views that one document can end before the user sees a text in its place. */
const MAX_LOST = 3

// With no handler, Android opens the address in a view of its own
const openNothing = () => {}

function parsed(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}
