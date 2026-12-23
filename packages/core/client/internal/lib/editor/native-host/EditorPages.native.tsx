import { log } from '@tinycld/core/client/lib/logger'
import { One } from 'one'
import { type RefObject, useCallback, useRef, useSyncExternalStore } from 'react'
import {
    Keyboard,
    Linking,
    Platform,
    StyleSheet,
    TextInput,
    type TextInputInstance,
    View,
} from 'react-native'
import { WebView } from 'react-native-webview'
import { navigationOf } from './link-policy'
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

async function openOutside(url: string) {
    try {
        await Linking.openURL(url)
    } catch (error) {
        // The device can have no app for the address. The address is a text of the user, so it is not in the log.
        log.warn('core.editor.webview', 'a link did not open', { error })
    }
}

/** True when the web view may load the address. */
function follow(url: string): boolean {
    const navigation = navigationOf(url)
    if (navigation === 'open') void openOutside(url)
    return navigation === 'stay'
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
    return (
        <One.UI.Portal hostName={key} name={key} style={styles.page}>
            <WebView<object>
                key={boot}
                ref={setView}
                source={{ html }}
                // Not a list of addresses: the library gives each other one to the device itself. `follow` decides.
                originWhitelist={ANY}
                onShouldStartLoadWithRequest={({ url }) => follow(url)}
                onOpenWindow={({ nativeEvent }) => follow(nativeEvent.targetUrl)}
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

const styles = StyleSheet.create({
    // With a real size, because a page with no size does not start
    parked: { position: 'absolute', left: -10000, top: 0, width: 320, height: 200 },
    page: { width: 320, height: 200 },
    view: { flex: 1 },
})
