import { SilentDocument } from '@tinycld/core/client/internal/file-viewer/SilentDocument'
import { SurfaceLoader } from '@tinycld/core/client/internal/file-viewer/SurfaceLoader'
import {
    DOCUMENT_FAILED,
    IMAGES_MISSING,
    SurfaceFailure,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import { surfaceShell } from '@tinycld/core/client/internal/file-viewer/surface-shell'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { useShown } from '@tinycld/core/client/internal/file-viewer/use-shown'
import { useSilence } from '@tinycld/core/client/internal/file-viewer/use-silence'
import { useViews } from '@tinycld/core/client/internal/file-viewer/use-views'
import { isPageAddress } from '@tinycld/core/client/internal/lib/is-page-address'
import { useMemo } from 'react'
import { Platform, View } from 'react-native'
import { WebView } from 'react-native-webview'

export { SURFACE_START_HEIGHT } from '@tinycld/core/client/internal/file-viewer/use-html-surface'
export type { HtmlSurfaceState } from '@tinycld/core/client/internal/file-viewer/use-shown'

/** As `HtmlSurface.tsx`, in a web view. */
export function HtmlSurface(props: HtmlSurfaceProps) {
    const { page, key, origin, height, isCut, isMissingImages, onMessage } = useHtmlSurface(props)
    // Of the document only, and not of its name: a new source loads the document again
    const source = useMemo(
        () => ({
            // On iOS, no load starts before the app answers, so the document needs no frame there
            html: Platform.OS === 'android' ? surfaceShell({ page, key, origin }) : page,
        }),
        [page, key, origin]
    )
    const { view, run, isFailed, isSilent, onLost, onSilent, onRetry } = useViews(key)
    const { isLoading, onDrawn } = useShown({ view, run, isFailed, isSilent }, props.onShown)
    if (isFailed) return <SurfaceFailure text={DOCUMENT_FAILED} />
    if (isSilent) return <SilentDocument onRetry={onRetry} />
    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <View>
                {/* Hidden from a screen reader while it is blank: the first prop is for iOS, the second for Android */}
                <View
                    accessibilityElementsHidden={isLoading}
                    importantForAccessibility={isLoading ? 'no-hide-descendants' : 'auto'}
                >
                    <DocumentView
                        key={view}
                        name={props.ariaLabel ?? 'Document'}
                        source={source}
                        height={height}
                        isCut={isCut}
                        isBlank={isLoading}
                        onMessage={onMessage}
                        onDrawn={onDrawn}
                        onLost={onLost}
                        onSilent={onSilent}
                    />
                </View>
                <SurfaceLoader isVisible={isLoading} />
            </View>
        </View>
    )
}

interface DocumentViewProps
    extends Pick<ReturnType<typeof useHtmlSurface>, 'height' | 'isCut' | 'onMessage'> {
    name: string
    source: { html: string }
    /** The loader is over the view, so the keys must not reach it. */
    isBlank: boolean
    /** The document told its height. */
    onDrawn: () => void
    onLost: () => void
    onSilent: () => void
}

function DocumentView(props: DocumentViewProps) {
    const { name, source, height, isCut, isBlank, onMessage, onDrawn, onLost, onSilent } = props
    const { onHeard, onLoadEnd } = useSilence(onSilent)
    return (
        <WebView<object>
            accessibilityLabel={name}
            focusable={!isBlank}
            source={source}
            onMessage={({ nativeEvent: { url, data } }) => {
                if (!isPageAddress(url) || !onMessage(parsed(data))) return
                onHeard()
                onDrawn()
            }}
            // Not a list of addresses: the library gives each other one to the device, with no question to us
            originWhitelist={ANY}
            // Only the document itself. A pressed link comes as a message. Android asks this only for 250 ms, and then it
            // loads the address. There, the frame of `surfaceShell` stops the document before that. This and the next
            // three props are a second protection.
            onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
            // With these two, the library refuses a new window itself, with no question to the app. With `false`, Android
            // would load the address in this view.
            setSupportMultipleWindows
            onOpenWindow={openNothing}
            onLoadStart={({ nativeEvent: { url } }) => {
                if (OTHER_PAGE.test(url)) onLost()
            }}
            onLoadEnd={onLoadEnd}
            // A long press on iOS would load the site of a link inside the app
            allowsLinkPreview={false}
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
    )
}

const ANY = ['*']

const OTHER_PAGE = /^https?:/i

// With no handler, Android opens the address in a view of its own
const openNothing = () => {}

function parsed(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}
