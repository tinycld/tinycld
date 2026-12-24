import { One } from 'one'
import { createRef, useCallback, useEffect, useSyncExternalStore } from 'react'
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
import { focusInput, onDrawn } from './focus-input'
import { followLink } from './open-link'
import { editorPages, type PooledPage } from './page-pool'
import { hiddenInputProps, isPlaced, PARKED, pageViewOf } from './page-view'

/** See `hiddenInputProps`. The app has one, and the pages of all editors use it. */
const hiddenInput = createRef<TextInputInstance>()

/** It must be the first view of the app that can take the focus. */
export function EditorFocusInput() {
    return Platform.OS === 'android' ? <HiddenInput /> : null
}

function HiddenInput() {
    const isWanted = useSyncExternalStore(
        focusInput.subscribe,
        focusInput.isWanted,
        focusInput.isWanted
    )
    useEffect(() => {
        focusInput.note({ isWanted, isReady: false })
        return onDrawn(() => focusInput.note({ isWanted, isReady: true }))
    }, [isWanted])
    useEffect(() => () => focusInput.note(null), [])
    return (
        <View
            style={styles.parked}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
        >
            <TextInput
                ref={hiddenInput}
                onFocus={() => focusInput.noteFocus(true)}
                onBlur={() => focusInput.noteFocus(false)}
                {...hiddenInputProps(isWanted)}
            />
        </View>
    )
}

/**
 * The web views of all native editors. Each shows at the place with its name, or outside the screen with no place. After
 * the routes in the tree: a web view with no place can take the focus too, and Android takes the first view that can.
 */
export function EditorPages() {
    const pages = useSyncExternalStore(editorPages.subscribe, editorPages.get, editorPages.get)
    return (
        <View
            style={styles.parked}
            pointerEvents="box-none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            {pages.map(page => (
                <EditorPage key={page.source.key} page={page} />
            ))}
        </View>
    )
}

function EditorPage({ page: { source, boot } }: { page: PooledPage }) {
    const { key, html, scrollEnabled, backgroundColor } = source
    const setView = useCallback(
        (view: WebView | null) => {
            if (!view) {
                editorPages.attach(key, boot, null)
                return
            }
            const page = pageViewOf(view, {
                opener: () => hiddenInput.current,
                isInputFocused: () => TextInput.State.currentlyFocusedInput() !== null,
                isKeyboardVisible: () => Keyboard.isVisible(),
            })
            editorPages.attach(key, boot, page)
        },
        [key, boot]
    )
    const onLost = () => editorPages.lose(key, boot)
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (isPlaced(layout)) editorPages.noteLayout(key)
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

const styles = StyleSheet.create({
    parked: { position: 'absolute', left: -10000, top: 0, ...PARKED },
    page: PARKED,
    view: { flex: 1 },
})
