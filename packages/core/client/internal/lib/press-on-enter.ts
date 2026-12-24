import { Platform, type PressableProps } from 'react-native'

type KeyDownEvent = Parameters<NonNullable<PressableProps['onKeyDown']>>[0]

/**
 * The property that makes Enter press a link on web, for a `Pressable` and for a `Text` with the role of a link. React
 * Native Web gives the focus to both and leaves Enter to the browser, which presses only a link with an address.
 */
export function pressOnEnter(press: () => void) {
    if (Platform.OS !== 'web') return null
    return {
        onKeyDown: (event: KeyDownEvent) => {
            if (event.nativeEvent.key !== 'Enter') return
            // A press can open a drawer, which takes the focus at once. The rest of the key would then press its first
            // button, which closes it.
            event.preventDefault()
            // A held key sends the event again and again, and each one would open a tab
            if ('repeat' in event.nativeEvent && event.nativeEvent.repeat) return
            press()
        },
    }
}
