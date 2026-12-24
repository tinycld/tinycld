import {
    DOCUMENT_HELD_BACK,
    isDocumentHeldBack,
} from '@tinycld/core/client/internal/file-viewer/document-hold'
import {
    DOCUMENT_FAILED,
    DOCUMENT_SILENT,
    IMAGES_MISSING,
    SurfaceNotice,
} from '@tinycld/core/client/internal/file-viewer/SurfaceNotice'
import { surfaceShell } from '@tinycld/core/client/internal/file-viewer/surface-shell'
import {
    type HtmlSurfaceProps,
    useHtmlSurface,
} from '@tinycld/core/client/internal/file-viewer/use-html-surface'
import { isPageAddress } from '@tinycld/core/client/internal/lib/is-page-address'
import { useMemo, useState } from 'react'
import { Platform, View } from 'react-native'
import { WebView } from 'react-native-webview'

/**
 * As `HtmlSurface.tsx`, in a web view. On Android, a sentence is in its place until `DocumentView` was tried on a device:
 * see `document-hold.ts`.
 */
export function HtmlSurface(props: HtmlSurfaceProps) {
    // Here too, for a page or a share editor of a package, which the viewer does not choose
    if (isDocumentHeldBack()) return <SurfaceNotice isVisible text={DOCUMENT_HELD_BACK} />
    return <DocumentView {...props} />
}

/** It has an export only for its test on Android, where `HtmlSurface` does not draw it yet. */
export function DocumentView(props: HtmlSurfaceProps) {
    const { page, key, origin, isHeard, height, isCut, isMissingImages, onMessage } =
        useHtmlSurface(props)
    // Of the document only, and not of its name: a new source loads the document again
    const source = useMemo(
        () => ({
            // On iOS, no load starts before the app answers, so the document needs no frame there
            html: Platform.OS === 'android' ? surfaceShell({ page, key, origin }) : page,
        }),
        [page, key, origin]
    )
    // The system ends the process of a view to get memory back. The view is then empty, and only a new one shows a page.
    // A document can also be the cause itself, and then each new view would end too.
    const [last, setLost] = useState({ page, count: 0 })
    const lost = last.page === page ? last.count : 0
    const onLost = () => setLost({ page, count: lost + 1 })
    // On Android, an old web view, or one that did not get a script, shows an empty frame or a document that is cut and
    // has dead links. The end of a load comes after its frame and its scripts, so a document that works spoke by then.
    const [silentPage, setSilentPage] = useState<string | null>(null)
    const onLoadEnd = () => {
        if (Platform.OS === 'android') setTimeout(() => setSilentPage(page), SILENT_MS)
    }
    if (lost >= MAX_LOST) return <SurfaceNotice isVisible text={DOCUMENT_FAILED} />
    if (silentPage === page && !isHeard) return <SurfaceNotice isVisible text={DOCUMENT_SILENT} />
    return (
        <View className="w-full">
            <SurfaceNotice isVisible={isMissingImages} text={IMAGES_MISSING} />
            <WebView<object>
                key={lost}
                accessibilityLabel={props.ariaLabel ?? 'Document'}
                source={source}
                onMessage={({ nativeEvent: { url, data } }) => {
                    if (isPageAddress(url)) onMessage(parsed(data))
                }}
                // Not a list of addresses: the library gives each other one to the device, with no question to us
                originWhitelist={ANY}
                // Only the document itself. A pressed link comes as a message. Android asks this only for 250 ms, and
                // then it loads the address. There, the frame of `surfaceShell` stops the document before that. This and
                // the next three props are a second protection.
                onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
                // With these two, the library refuses a new window itself, with no question to the app. With `false`,
                // Android would load the address in this view.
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
        </View>
    )
}

const ANY = ['*']

/** The views that one document can end before the user sees a text in its place. */
const MAX_LOST = 3

/** A message can come a short time after the end of the load. */
const SILENT_MS = 3000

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
