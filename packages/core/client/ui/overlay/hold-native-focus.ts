import { useEffect, useInsertionEffect, useLayoutEffect } from 'react'
import { Keyboard, Platform, TextInput, type ViewInstance } from 'react-native'

/** What `holdFocusOut` reads and does, so the rule runs without a device. */
export interface FocusPort<N> {
    /** The text input that holds the focus, if any. */
    focused: () => N | null | undefined
    /** The input is inside the held content. */
    contains: (input: N) => boolean
    blur: (input: N) => void
    /** Calls the listener each time the keyboard shows; returns the unsubscribe. */
    onKeyboardShow: (listener: () => void) => () => void
}

/**
 * Keeps the focus out of content that a cover holds out of play. An input
 * inside that focused before the cover came up loses the focus now; one that
 * takes it later (it mounts lazily and autofocuses) shows the keyboard, and
 * loses the focus then. Returns the release.
 */
export function holdFocusOut<N>(port: FocusPort<N>): () => void {
    blurInside(port)
    return port.onKeyboardShow(() => blurInside(port))
}

/** Takes the focus from an input inside the content. An input outside keeps it. */
export function blurInside<N>(port: Omit<FocusPort<N>, 'onKeyboardShow'>): void {
    const focused = port.focused()
    if (focused != null && port.contains(focused)) port.blur(focused)
}

const inputsIn = (container: ViewInstance) => ({
    focused: () => TextInput.State.currentlyFocusedInput(),
    contains: (input: ViewInstance) => container.contains(input),
    blur: (input: ViewInstance) => TextInput.State.blurTextInput(input),
})

/**
 * Native: `holdFocusOut` for a covered View. pointerEvents and the
 * accessibility props stop new presses and the screen reader, but a focused
 * TextInput keeps taking keys and `onSubmitEditing` without this. A hardware
 * keyboard (iOS) shows no keyboard, so the listener does not fire for it: core's
 * text inputs are read-only while covered (`useCoveredInputProps`), and this is
 * the backup for a raw RN TextInput.
 */
export function holdNativeFocusOut(container: ViewInstance): () => void {
    return holdFocusOut({
        ...inputsIn(container),
        onKeyboardShow: listener => {
            const subscription = Keyboard.addListener('keyboardDidShow', listener)
            return () => subscription.remove()
        },
    })
}

/** `holdNativeFocusOut` while `isHeld`. A browser takes the focus from a hidden element by itself. */
export function useHoldNativeFocusOut(isHeld: boolean, container: ViewInstance | null): void {
    useEffect(() => {
        if (Platform.OS === 'web' || !isHeld || !container) return
        return holdNativeFocusOut(container)
    }, [isHeld, container])
}

/** Native: takes the focus from an input inside the container, now. */
export function blurNativeInside(container: ViewInstance): void {
    blurInside(inputsIn(container))
}

/**
 * Native: takes the focus from the focused input when a layer opens. A press on a button leaves the focus in the field of
 * the page, and the keys would go to that hidden field.
 *
 * In an insertion effect, which runs before React Native gets the content of the layer. A field in it with `autoFocus`
 * takes the focus after this. The other order is a fault on Android: a blur closes the keyboard, also when another field
 * has the focus by then.
 *
 * On Android a blur does not stop the keys of a hardware keyboard: `LayerFocusHolder` takes the focus after it.
 */
export function useBlurOnOpen(isOpen: boolean): void {
    useInsertionEffect(() => {
        if (Platform.OS === 'web' || !isOpen) return
        const focused = TextInput.State.currentlyFocusedInput()
        if (focused != null) TextInput.State.blurTextInput(focused)
    }, [isOpen])
}

/**
 * Native: takes the focus from an input inside an overlay when the overlay starts to close, also when its owner goes
 * away. A press on a button leaves the focus in the field, and React Native takes it only when the field unmounts: on
 * Android the keyboard stayed open. The cleanup of a layout effect runs before the field goes.
 *
 * It must arrive before the field goes: when a view with the focus goes away, Android gives the focus to the first view of
 * the window that takes it. An input would then keep the keyboard open. The order of the calls is not sufficient: React
 * Native sends the blur at the end of the JS task, and a mount from the UI thread can send the removal earlier, for
 * example a layout animation of Reanimated or a state update of a scroll view. So on Android a removed view must stay one
 * frame more: the overlay hosts do this (`host.tsx`), and the exit animation of the Drawer does it.
 *
 * With reduced motion the Drawer has no exit, and its views can go too early. The host does not help the help drawer: the
 * content that it keeps still has the open Drawer, so the blur comes only in the commit of the removal.
 *
 * An inline Drawer does not have this: it is not a layer, and it gives no container.
 */
export function useBlurOnClose(isOpen: boolean, container: ViewInstance | null): void {
    useLayoutEffect(() => {
        if (Platform.OS === 'web' || !isOpen || !container) return
        return () => blurNativeInside(container)
    }, [isOpen, container])
}
