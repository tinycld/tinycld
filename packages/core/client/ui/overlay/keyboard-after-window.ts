import { useEffect, useState } from 'react'
import {
    AppState,
    codegenNativeCommands,
    Platform,
    TextInput,
    type ViewInstance,
} from 'react-native'
import { isUserField } from './user-field'

// Only the native provider imports this file: React Native Web has no `codegenNativeCommands`.

interface InputCommands {
    focus: (input: ViewInstance) => void
}

// `TextInput.focus()` does nothing for the input that has the focus. This command asks for the keyboard each time.
const Commands = codegenNativeCommands<InputCommands>({ supportedCommands: ['focus'] })

type Input = ReturnType<typeof TextInput.State.currentlyFocusedInput>

/** Exported for the test. The app uses `useKeyboardAfterWindow`. */
export function keyboardAfterWindow() {
    /** Set from the loss of the window until the request, or until nothing is left to wait for. */
    let wait: { before: Input; isBack: boolean } | null = null
    /** The last field of the user that took the focus, until the event of its blur. */
    let userField: Input

    const askForNewField = () => {
        const input = TextInput.State.currentlyFocusedInput()
        if (!wait?.isBack || input == null || !isUserField(input)) return
        const isNew = input !== wait.before
        wait = null
        if (isNew) Commands.focus(input)
    }

    return {
        start: () => {
            const blur = AppState.addEventListener('blur', () => {
                wait = { before: TextInput.State.currentlyFocusedInput(), isBack: false }
            })
            const focus = AppState.addEventListener('focus', () => {
                if (wait === null) return
                wait.isBack = true
                askForNewField()
            })
            return () => {
                blur.remove()
                focus.remove()
            }
        },
        onFocus: () => {
            const input = TextInput.State.currentlyFocusedInput()
            if (input != null && isUserField(input)) userField = input
            askForNewField()
        },
        // The events of a new layer can come in the wrong order: its field takes the focus from the hidden input, and the
        // events of the field come first. After the blur of the hidden input, React Native then knows no focused input. A
        // menu gives no keyboard, and the layer does not take the focus from its field when it closes.
        //
        // The field has the focus as long as its own blur did not come. Seen in the logs of a device. The reason is only
        // read in the source of React Native: the events of new views wait, and leave in the order of a hash map.
        onBlur: ({ target }: { target?: object | number }) => {
            if (target === userField) userField = undefined
            const isOfHiddenInput = typeof target === 'object' && !isUserField(target)
            if (!isOfHiddenInput || !userField?.isConnected) return
            // Does nothing when the state is right. If not, it asks for the keyboard too, as `autoFocus` did.
            if (TextInput.State.currentlyFocusedInput() == null)
                TextInput.State.focusTextInput(userField)
        },
        onTouchStartCapture: () => {
            // The press in the menu comes before the window is back
            if (wait?.isBack) wait = null
        },
    }
}

/**
 * Android: a menu or a popover is a window of its own. When a press in it opens a dialog, a field with `autoFocus` takes
 * the focus and asks for the keyboard one time, while the window of the menu still has the focus. Android ignores that.
 * So the field asks again when the window of the app has the focus.
 *
 * The event of the window can come before the one of the field. Then the next field that takes the focus asks, until the
 * user touches the screen or the window loses the focus again.
 *
 * Only a field that took the focus after the loss of the window. For the field from before, the user can have closed the
 * keyboard.
 *
 * Gives the props of the view around the app: the focus of each field and each touch comes to it.
 */
export function useKeyboardAfterWindow() {
    const [{ start, ...props }] = useState(keyboardAfterWindow)
    useEffect(() => (Platform.OS === 'android' ? start() : undefined), [start])
    return Platform.OS === 'android' ? props : null
}
