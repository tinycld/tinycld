import { onKeyUp } from '@tinycld/core/client/internal/lib/on-key-up'
import { Platform, type PressableProps } from 'react-native'

type KeyDownEvent = Parameters<NonNullable<PressableProps['onKeyDown']>>[0]

/**
 * For the `onKeyDown` of a radio, a checkbox or a switch, which Space changes (WAI-ARIA). The `Pressable` of React Native
 * Web presses on Space only for the role of a button. It presses on Enter for each role but the one of a link: see
 * `pressOnEnter`. As with a button, the press comes when the user lets go of the key.
 */
export function pressOnSpace(event: KeyDownEvent, press: () => void): void {
    if (Platform.OS !== 'web' || event.defaultPrevented) return
    if (event.nativeEvent.key !== ' ') return
    // Space scrolls the page
    event.preventDefault()
    // A held key sends the event again and again. It can also come from an element that had the focus before.
    if ('repeat' in event.nativeEvent && event.nativeEvent.repeat) return
    onKeyUp(' ', press)
}
