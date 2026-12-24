import { SilentDocument } from '@tinycld/core/client/internal/file-viewer/SilentDocument'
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
import { useSilence } from '@tinycld/core/client/internal/file-viewer/use-silence'
import { isPageAddress } from '@tinycld/core/client/internal/lib/is-page-address'
import { useMemo, useState } from 'react'
import { Platform, View } from 'react-native'
import { WebView } from 'react-native-webview'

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
    const { view, isFailed, isSilent, onLost, onSilent, onRetry } = useViews(key)
    if (isFailed) return <SurfaceFailure text={DOCUMENT_FAILED} />
    if (isSilent) return <SilentDocument onRetry={onRetry} />
    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <DocumentView
                key={view}
                name={props.ariaLabel ?? 'Document'}
                source={source}
                height={height}
                isCut={isCut}
                onMessage={onMessage}
                onLost={onLost}
                onSilent={onSilent}
            />
        </View>
    )
}

/** The views that one document can end before the user sees a text in its place. */
const MAX_LOST = 3

/**
 * The view of the document with this key. Each new document has a new view, so nothing that an old one tells or measures
 * counts for the next document.
 */
function useViews(key: string) {
    // The system ends the process of a view to get memory back. The view is then empty, and only a new one shows a page.
    // A document can also be the cause itself, and then each new view would end too.
    const [last, setLast] = useState({ key, lost: 0, retries: 0 })
    const { lost, retries } = last.key === key ? last : { lost: 0, retries: 0 }
    const view = `${key} ${lost} ${retries}`
    const [silentView, setSilentView] = useState('')
    return {
        view,
        isFailed: lost >= MAX_LOST,
        isSilent: silentView === view,
        onLost: () => setLast({ key, lost: lost + 1, retries }),
        onSilent: () => setSilentView(view),
        onRetry: () => setLast({ key, lost, retries: retries + 1 }),
    }
}

interface DocumentViewProps
    extends Pick<ReturnType<typeof useHtmlSurface>, 'height' | 'isCut' | 'onMessage'> {
    name: string
    source: { html: string }
    onLost: () => void
    onSilent: () => void
}

function DocumentView(props: DocumentViewProps) {
    const { name, source, height, isCut, onMessage, onLost, onSilent } = props
    const { onHeard, onLoadEnd } = useSilence(onSilent)
    return (
        <WebView<object>
            accessibilityLabel={name}
            source={source}
            onMessage={({ nativeEvent: { url, data } }) => {
                if (isPageAddress(url) && onMessage(parsed(data))) onHeard()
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
            // Not on iOS yet: "Open items" of `CONVERSION.md`
            onLoadEnd={Platform.OS === 'android' ? onLoadEnd : undefined}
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
