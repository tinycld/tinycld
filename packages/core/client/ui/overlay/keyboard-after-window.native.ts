import {
    AppState,
    codegenNativeCommands,
    Platform,
    TextInput,
    type ViewInstance,
} from 'react-native'
import { isUserField } from './user-field'

interface InputCommands {
    focus: (input: ViewInstance) => void
}

// `TextInput.focus()` does nothing for the input that has the focus. This command asks for the keyboard each time.
const Commands = codegenNativeCommands<InputCommands>({ supportedCommands: ['focus'] })

/**
 * Android: a menu or a popover is a window of its own. When a press in it opens a dialog, a field with `autoFocus` takes
 * the focus and asks for the keyboard one time, while the window of the menu still has the focus. Android ignores that.
 * So the field asks again when the window of the app has the focus.
 *
 * Only a field that took the focus in between. For the field from before, the user can have closed the keyboard.
 *
 * Gives the function that ends it.
 */
export function askForKeyboardAfterWindow(): () => void {
    if (Platform.OS !== 'android') return () => {}
    const focused = () => TextInput.State.currentlyFocusedInput()
    /** Set while another window has the focus. */
    let away: { before: ReturnType<typeof focused> } | null = null
    const blur = AppState.addEventListener('blur', () => {
        away = { before: focused() }
    })
    const focus = AppState.addEventListener('focus', () => {
        const input = focused()
        const isNew = away !== null && input !== away.before
        away = null
        if (isNew && input != null && isUserField(input)) Commands.focus(input)
    })
    return () => {
        blur.remove()
        focus.remove()
    }
}
