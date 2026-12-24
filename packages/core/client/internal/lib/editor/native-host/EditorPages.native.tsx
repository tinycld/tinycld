import { markAsNoUserField } from '@tinycld/core/client/ui/overlay/user-field'
import { One } from 'one'
import { createRef, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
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

/** They must be the first views of the app that can take the focus. */
export function EditorFocusInput() {
    useEffect(() => focusInput.lookAtOthers(otherInput), [])
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') focusInput.endPresses()
        })
        return () => subscription.remove()
    }, [])
    if (Platform.OS !== 'android') return <BlurForPress />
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
 * It comes and goes, because React Native does not take `focusable` back. It is larger than the screen, so it is on no side
 * of another view, and an arrow key does not find it.
 */
function FocusGuard() {
    const isGuarded = useSyncExternalStore(
        focusInput.subscribe,
        focusInput.isGuarded,
        focusInput.isGuarded
    )
    const [turn, setTurn] = useState(0)
    // After a press on a text, the guard keeps the focus until the hidden input can take it. JS hears of the press first. With
    // no press, the user moves with Tab. When React takes the view away, Android gives the focus to the first view that
    // can take it, as with no guard, and the new view comes after that. A new view does not get the focus by itself, also
    // when no other view can take it (`sizeChange` and `isLayoutValid` in View of Android). So each key gives one turn.
    const pass = () => {
        if (!focusInput.isWanted()) setTurn(last => last + 1)
    }
    if (!isGuarded) return null
    return (
        <View
            focusable
            collapsable={false}
            key={turn}
            onFocus={pass}
            style={styles.guard}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
        />
    )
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

/** The user can press on a text while another input has the focus. The keys must not go on to that input. */
function takeFocusForPress() {
    if (otherInput()) hiddenInput.current?.focus()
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
    // Not from the size of its parent, which has no height: Android gives no focus to a view with no size. With no opacity,
    // Android shows no mark of the focus.
    guard: {
        position: 'absolute',
        left: -5000,
        top: -5000,
        width: 10000,
        height: 10000,
        opacity: 0,
    },
    page: PARKED,
    view: { flex: 1 },
})
