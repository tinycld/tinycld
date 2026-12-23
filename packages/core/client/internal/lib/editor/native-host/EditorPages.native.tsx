import { One } from 'one'
import { type RefObject, useCallback, useRef, useSyncExternalStore } from 'react'
import {
    Keyboard,
    type LayoutChangeEvent,
    Platform,
    StyleSheet,
    TextInput,
    type TextInputInstance,
    View,
} from 'react-native'
import { WebView } from 'react-native-webview'
import { followLink } from './open-link'
import { editorPages, type PooledPage } from './page-pool'

/** The web views of all native editors. Each shows at the place with its name, or outside the screen with no place. */
export function EditorPages() {
    const pages = useSyncExternalStore(editorPages.subscribe, editorPages.get, editorPages.get)
    const opener = useRef<TextInputInstance | null>(null)
    return (
        <View
            style={styles.parked}
            pointerEvents="box-none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            {pages.map(page => (
                <EditorPage key={page.source.key} page={page} opener={opener} />
            ))}
            {Platform.OS === 'android' ? <TextInput ref={opener} caretHidden /> : null}
        </View>
    )
}

interface EditorPageProps {
    page: PooledPage
    /**
     * An input that opens the keyboard of Android. For a page, Android opens it only after the user pressed in that page
     * one time, and the first press is on the read view. It stays open when the focus goes on to the page.
     */
    opener: RefObject<TextInputInstance | null>
}

function EditorPage({ page: { source, boot }, opener }: EditorPageProps) {
    const { key, html, scrollEnabled, backgroundColor } = source
    const setView = useCallback(
        (view: WebView | null) => {
            if (!view) {
                editorPages.attach(key, boot, null)
                return
            }
            editorPages.attach(key, boot, {
                postMessage: data => view.postMessage(data),
                requestFocus: () => {
                    // An input that goes away with the focus, as the one of a dialog, closes the keyboard
                    const isInputFocused = TextInput.State.currentlyFocusedInput() !== null
                    if (isInputFocused || !Keyboard.isVisible()) opener.current?.focus()
                    view.requestFocus()
                },
            })
        },
        [key, boot, opener]
    )
    const onLost = () => editorPages.lose(key, boot)
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        const isParked = layout.width === PARKED.width && layout.height === PARKED.height
        if (!isParked) editorPages.noteLayout(key)
    }
    return (
        <One.UI.Portal hostName={key} name={key} style={styles.page}>
            <WebView<object>
                key={boot}
                onLayout={onLayout}
                ref={setView}
                source={{ html }}
                // Not a list of addresses: the library gives each other one to the device. `followLink` decides.
                originWhitelist={ANY}
                onShouldStartLoadWithRequest={({ url }) => followLink(url)}
                onOpenWindow={({ nativeEvent }) => followLink(nativeEvent.targetUrl)}
                onMessage={({ nativeEvent }) =>
                    editorPages.receive(key, boot, nativeEvent.url, nativeEvent.data)
                }
                onContentProcessDidTerminate={onLost}
                onRenderProcessGone={onLost}
                scrollEnabled={scrollEnabled}
                style={[styles.view, { backgroundColor }]}
                // The keyboard opens when the app puts the caret in the text, not only after a press in the page
                keyboardDisplayRequiresUserAction={false}
                automaticallyAdjustContentInsets={false}
                allowFileAccess={false}
                domStorageEnabled={false}
                geolocationEnabled={false}
                incognito
                webviewDebuggingEnabled={__DEV__}
            />
        </One.UI.Portal>
    )
}

const ANY = ['*']

// With a real size, because a page with no size does not start
const PARKED = { width: 320, height: 200 }

const styles = StyleSheet.create({
    parked: { position: 'absolute', left: -10000, top: 0, ...PARKED },
    page: PARKED,
    view: { flex: 1 },
})
