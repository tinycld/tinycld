import { One } from 'one'
import { createRef, useCallback, useEffect, useSyncExternalStore } from 'react'
import {
    AppState,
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

/** They must be the first views of the app that can take the focus. */
export function EditorFocusInput() {
    if (Platform.OS !== 'android') return null
    return (
        <>
            <HiddenInput />
            <FocusGuard />
        </>
    )
}

/**
 * With no focus in the app, the first key of a hardware keyboard gives the focus to the first view that can take it
 * (`leaveTouchMode` in ViewRootImpl of Android), and the key goes there. When JS is busy, as after a start of the app, that
 * is before JS hears of a press on a text. So on a screen with a text that the user can edit, this view takes the focus,
 * and the key goes away. It is not an input: it opens no keyboard, and it cannot take the focus after a touch.
 *
 * It comes and goes, because React Native does not take `focusable` back.
 */
function FocusGuard() {
    const isGuarded = useSyncExternalStore(
        focusInput.subscribe,
        focusInput.isGuarded,
        focusInput.isGuarded
    )
    if (!isGuarded) return null
    return (
        <View
            focusable
            collapsable={false}
            style={styles.parked}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
        />
    )
}

/** The user can press on a text while another input has the focus. The keys must not go on to that input. */
function takeFocusForPress() {
    const focused = TextInput.State.currentlyFocusedInput()
    if (focused != null && focused !== hiddenInput.current) hiddenInput.current?.focus()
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
    useEffect(() => focusInput.onPress(takeFocusForPress), [])
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') focusInput.endPresses()
        })
        return () => subscription.remove()
    }, [])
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
