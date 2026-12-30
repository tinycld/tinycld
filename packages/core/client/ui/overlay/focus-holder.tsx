import { type RefObject, useEffect, useRef, useState } from 'react'
import {
    Keyboard,
    Platform,
    StyleSheet,
    TextInput,
    type TextInputInstance,
    View,
} from 'react-native'
import { useIsAbandoned } from './covered'
import { afterBlur } from './hold-native-focus'
import { markAsNoUserField } from './user-field'

// Two places for the focus of Android that do no harm. On Android, a blur is not the end: the keyboard goes on to serve
// the last input until another view has the focus, so the keys of a hardware keyboard go to a field that nobody sees.

/**
 * Before API 30, a `ScrollView` of React Native does not know if the keyboard is open, and takes each focused input for an
 * open keyboard: the first press in the layer would only take the focus from the holder. So there is no holder there, and
 * the keys of a hardware keyboard can go to the hidden field.
 */
const canHold = () => Platform.OS === 'android' && !(Number(Platform.Version) < 30)

/** True until the blur that comes with the end of `isOn` is sent (see `afterBlur`). */
function useOnUntilBlur(isOn: boolean): boolean {
    const [wasOn, setWasOn] = useState(isOn)
    useEffect(() => {
        if (isOn === wasOn) return
        if (isOn) return setWasOn(true)
        return afterBlur(() => setWasOn(false))
    }, [isOn, wasOn])
    return isOn || wasOn
}

/**
 * When the user starts the app again from its icon, Android opens the keyboard for any text input that has the focus, and
 * does not look at `showSoftInputOnFocus`. That is only for a new window focus, so the input can take the focus back.
 */
function useNoKeyboard(isShown: boolean, input: RefObject<TextInputInstance | null>): void {
    useEffect(() => {
        if (!isShown) return
        let cancel = () => {}
        const shows = Keyboard.addListener('keyboardDidShow', () => {
            if (!input.current?.isFocused()) return
            Keyboard.dismiss()
            cancel = afterBlur(() => {
                if (TextInput.State.currentlyFocusedInput() == null) input.current?.focus()
            })
        })
        return () => {
            cancel()
            shows.remove()
        }
    }, [isShown, input])
}

/** The holders of the open layers, the front one last. */
const holders: (() => void)[] = []

/**
 * Gives the focus back to the holder of the front layer. Call it on native when the field with the focus is gone and
 * another view gets the cursor of the screen reader. React Native makes each text that changes focusable for a moment.
 * While no view has the focus, Android gives it to such a text, and TalkBack goes there.
 */
export function holdLayerFocus(): void {
    holders.at(-1)?.()
}

function useAsHolder(isShown: boolean, input: RefObject<TextInputInstance | null>): void {
    useEffect(() => {
        if (!isShown) return
        const hold = () => input.current?.focus()
        holders.push(hold)
        return () => {
            holders.splice(holders.indexOf(hold), 1)
        }
    }, [isShown, input])
}

/**
 * Holds the focus in a layer that has no field with `autoFocus`. The first child of the surface: Android attaches the
 * views in their order, so such a field takes the focus after this.
 *
 * A text input by choice: `useBlurOnClose` takes the focus from it as from each other field of the layer. A `View` with
 * `hasTVPreferredFocus` could take the focus too. The input asks for no keyboard and keeps no text.
 */
export function LayerFocusHolder({ isActive = true }: { isActive?: boolean }) {
    const isAbandoned = useIsAbandoned()
    const isShown = useOnUntilBlur(canHold() && isActive && !isAbandoned)
    const input = useRef<TextInputInstance>(null)
    useNoKeyboard(isShown, input)
    useAsHolder(isShown, input)
    if (!isShown) return null
    return (
        <View style={styles.hidden} pointerEvents="none" importantForAccessibility="no">
            <TextInput
                // It takes the focus before the field with `autoFocus`, and must not take the place of that field
                ref={node => {
                    markAsNoUserField(node)
                    input.current = node
                }}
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
 * Not a text input: that would take the focus after a touch too, and the keyboard must then close.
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
