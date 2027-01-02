import { onKeyUp } from '@tinycld/core/client/internal/lib/on-key-up'
import { Platform, type PressableProps } from 'react-native'

type KeyDownEvent = Parameters<NonNullable<PressableProps['onKeyDown']>>[0]

/**
 * The `onKeyDown` of a radio, a checkbox or a switch, which Space changes (WAI-ARIA). The `Pressable` of React Native Web
 * presses on Space only for the role of a button. It presses on Enter for each role but the one of a link: see
 * `pressOnEnter`. As with a button, the press comes when the user lets go of the key. It does nothing on a disabled
 * control and on a radio that is chosen then.
 */
export function pressOnSpace(event: KeyDownEvent): void {
    if (Platform.OS !== 'web' || event.defaultPrevented) return
    if (event.nativeEvent.key !== ' ') return
    // Space scrolls the page
    event.preventDefault()
    // A held key sends the event again and again. It can also come from an element that had the focus before.
    if ('repeat' in event.nativeEvent && event.nativeEvent.repeat) return
    const element = document.activeElement
    if (element instanceof HTMLElement) onKeyUp(' ', () => press(element))
}

/**
 * A click, and not a function that the caller gives in the `keydown`: another person can change a list while the key is
 * down, and that function would put the old list back. The click runs the `onPress` of the last render.
 * Known limit: after a selection of text in the control, React Native Web ignores the click until the next press.
 */
function press(element: HTMLElement) {
    if (Platform.OS !== 'web') return
    const isChosen =
        element.getAttribute('role') === 'radio' && element.getAttribute('aria-checked') === 'true'
    if (!isChosen) element.click()
}
