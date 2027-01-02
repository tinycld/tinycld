import { Platform } from 'react-native'

let stopWaiting = () => {}

/**
 * Only for the web, in a `keydown`: runs `act` when the user lets go of the key. It does nothing when the focus went to
 * another element or when the element is disabled then. An act in the `keydown` itself can open a dialog, which takes the
 * focus at once. The rest of a long press would then press the first button of it.
 */
export function onKeyUp(key: string, act: () => void): void {
    if (Platform.OS !== 'web') return
    stopWaiting()
    const element = document.activeElement
    const stop = () => {
        document.removeEventListener('keyup', onUp, true)
        window.removeEventListener('blur', stop)
    }
    const onUp = (event: KeyboardEvent) => {
        if (event.key !== key) return
        stop()
        const isOff = element?.getAttribute('aria-disabled') === 'true'
        if (document.activeElement === element && !isOff) act()
    }
    // In the capture phase: a parent can stop the event
    document.addEventListener('keyup', onUp, true)
    // A key that comes up in another window sends no event here
    window.addEventListener('blur', stop)
    stopWaiting = stop
}
