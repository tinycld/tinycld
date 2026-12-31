import { isEditorFocused } from '@tinycld/core/client/internal/lib/shortcuts/editor-focus-state'
import { markAsNoUserField } from '@tinycld/core/client/ui/overlay/user-field'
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

function setHiddenInput(input: TextInputInstance | null) {
    hiddenInput.current = input
    // The kit asks for the keyboard when a field takes the focus as a menu closes
    markAsNoUserField(input)
}

/** The input with the focus, when it is not the hidden one. */
function otherInput() {
    const focused = TextInput.State.currentlyFocusedInput()
    return focused === hiddenInput.current ? null : (focused ?? null)
}

function useWindowFocus() {
    useEffect(() => {
        if (Platform.OS !== 'android') return
        const blur = AppState.addEventListener('blur', () => focusInput.noteWindow(false))
        const focus = AppState.addEventListener('focus', () => focusInput.noteWindow(true))
        return () => {
            blur.remove()
            focus.remove()
            focusInput.noteWindow(true)
        }
    }, [])
}

/**
 * It must be the first input of the app. Only `FocusPark` of the kit is before it, which takes no focus after a touch. With
 * a hardware keyboard and no focus in the app, the first key gives the focus to that one (`leaveTouchMode` in ViewRootImpl
 * of Android), and the key goes away. So also a key that comes before JS hears of a press on a text goes into no field.
 */
export function EditorFocusInput() {
    useEffect(() => focusInput.lookAtOthers(otherInput), [])
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') focusInput.endPresses()
        })
        return () => subscription.remove()
    }, [])
    useWindowFocus()
    return Platform.OS === 'android' ? <HiddenInput /> : <BlurForPress />
}

/**
 * iOS has no hidden input, and a press on a text does not take the focus from another input. The keyboard closes with the
 * blur, so a page that is ready takes the focus itself: only the keys of a short time go into the other input then.
 */
function BlurForPress() {
    useEffect(
        () =>
            focusInput.onPress(isPageReady => {
                if (!isPageReady) otherInput()?.blur()
            }),
        []
    )
    return null
}

/**
 * The user can press on a text while another input has the focus, and the keys must not go on to that input. With no
 * input, the keyboard opens now, and not when the page is ready: the first page of the app needs one to two seconds. The
 * page of an open edit keeps the focus until it moves, because it takes the keys itself.
 */
function takeFocusForPress() {
    if (!isEditorFocused()) hiddenInput.current?.focus()
}

/** Android ignores it when a key came that JS did not hear of yet. `noteText` then gets that key. */
function emptyHiddenInput() {
    hiddenInput.current?.clear()
    focusInput.noteText('')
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
    useEffect(() => {
        if (!isWanted) emptyHiddenInput()
    }, [isWanted])
    useEffect(() => () => focusInput.note(null), [])
    useEffect(() => focusInput.onPress(takeFocusForPress), [])
    return (
        <View
            style={styles.parked}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
        >
            <TextInput
                ref={setHiddenInput}
                onFocus={() => focusInput.noteFocus(true)}
                onBlur={() => focusInput.noteFocus(false)}
                onChangeText={focusInput.noteText}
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
    const { key, html, scrollEnabled, backgroundColor, onTouch } = source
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
                onTouchStart={onTouch}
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
