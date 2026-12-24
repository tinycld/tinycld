import { Platform, type PressableProps } from 'react-native'

type KeyDownEvent = Parameters<NonNullable<PressableProps['onKeyDown']>>[0]

/**
 * For the `onKeyDown` of a switch or a checkbox, which Space changes (WAI-ARIA). The `Pressable` of React Native Web
 * presses on Space only for the role of a button. It presses on Enter for each role but the one of a link: see
 * `pressOnEnter`.
 */
export function pressOnSpace(event: KeyDownEvent, press: () => void): void {
    if (Platform.OS !== 'web' || event.defaultPrevented) return
    if (event.nativeEvent.key !== ' ') return
    // Space scrolls the page
    event.preventDefault()
    // A held key sends the event again and again, and each one would change the choice back
    if ('repeat' in event.nativeEvent && event.nativeEvent.repeat) return
    press()
}
