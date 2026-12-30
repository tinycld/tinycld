import { showField } from '@tinycld/core/client/internal/components/show-field'
import { revealField } from '@tinycld/core/client/internal/lib/forms/reveal-field'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import {
    type HostInstance,
    Platform,
    type TextInputInstance,
    type ViewInstance,
} from 'react-native'

const isTextInput = (control: HostInstance): control is TextInputInstance => 'isFocused' in control

/**
 * Brings the user to the control of a field, or to the wrong control in the view around it. On the web, the browser
 * scrolls to what gets the focus. A phone does this only for a text input, and not for one that has the focus already.
 */
export function focusField(control: HostInstance): void {
    if (Platform.OS === 'web') {
        const node = control as unknown as HTMLElement
        if (node.matches('input, textarea, [tabindex="0"]')) node.focus()
        else revealField(control as ViewInstance)
        return
    }
    if (isTextInput(control)) control.focus()
    else moveFocus(control)
    showField(control)
}
