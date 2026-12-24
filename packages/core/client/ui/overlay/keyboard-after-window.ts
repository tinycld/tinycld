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
        onFocus: askForNewField,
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
