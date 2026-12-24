import { Platform, StyleSheet, TextInput, View } from 'react-native'
import { useIsAbandoned } from './covered'

// Two places for the focus of Android that do no harm. On Android, a blur is not the end: the keyboard goes on to serve
// the last input until another view has the focus, so the keys of a hardware keyboard go to a field that nobody sees.

/**
 * Holds the focus in a layer that has no field with `autoFocus`. The first child of the surface: Android attaches the
 * views in their order, so such a field takes the focus after this.
 *
 * A text input, because React Native can focus no other view. It opens no keyboard and keeps no text. `useBlurOnClose`
 * takes the focus from it as from each other field of the layer.
 */
export function LayerFocusHolder({ isActive = true }: { isActive?: boolean }) {
    const isAbandoned = useIsAbandoned()
    if (Platform.OS !== 'android' || !isActive || isAbandoned) return null
    return (
        <View style={styles.hidden} pointerEvents="none" importantForAccessibility="no">
            <TextInput
                testID="layer-focus-holder"
                autoFocus
                showSoftInputOnFocus={false}
                caretHidden
                maxLength={0}
                // The return key must not take the focus away
                submitBehavior="submit"
                autoComplete="off"
                importantForAccessibility="no"
                style={styles.input}
            />
        </View>
    )
}

/**
 * The first view of the app that can take the focus. With a hardware keyboard, Android gives the focus to that one when
 * the view with the focus goes away, or at the first key when no view has it. Without this it is a button or a field of
 * the page, and Space or Enter would press it. This one does nothing for a key.
 *
 * Not a text input: after a touch, only an input can take the focus, and the keyboard must then close.
 */
export function FocusPark() {
    if (Platform.OS !== 'android') return null
    return (
        <View
            testID="focus-park"
            focusable
            collapsable={false}
            pointerEvents="none"
            importantForAccessibility="no"
            style={styles.hidden}
        />
    )
}

// Android gives no focus to a view with no size
const styles = StyleSheet.create({
    hidden: { position: 'absolute', top: 0, left: 0, width: 1, height: 1, opacity: 0 },
    input: { width: 1, height: 1, padding: 0 },
})
