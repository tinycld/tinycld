import { AccessibilityInfo, type HostInstance, Platform } from 'react-native'

/**
 * Moves focus to a control after the UI changed under it (a row moved, a row
 * removed). On web that is DOM focus, which keyboard and screen-reader users
 * share. On native `focus()` does nothing on a non-text view, so the screen
 * reader's cursor (VoiceOver, TalkBack) is moved instead. `isStillWanted` is asked on native before the event goes
 * out, a frame after the call.
 */
export function moveFocus(target: HostInstance, isStillWanted?: () => boolean) {
    if (Platform.OS === 'web') {
        target.focus()
        return
    }
    // A target that is new has no native view yet: React Native mounts a commit at the end of its JS task, and this
    // event does not wait for that. A frame callback is a later task, so the event is behind the mount.
    requestAnimationFrame(() => {
        if (isStillWanted?.() === false) return
        AccessibilityInfo.sendAccessibilityEvent(target, 'focus')
    })
}
