import { log } from '@tinycld/core/client/lib/logger'
import { One } from 'one'

/**
 * Haptics are an extra: a simulator or a device with no vibrator must never give an error to the gesture that asked for
 * one. On the web, One does nothing.
 */
function fire(perform: () => void) {
    try {
        perform()
    } catch (error) {
        log.debug('core.haptics', 'the device gave no haptic feedback', { error })
    }
}

/** Light physical tick for grabbing or lifting something (drag activation). */
export function hapticImpactLight() {
    fire(() => One.Haptics.impact('light'))
}

/** Selection change — crossing into a new container or slot mid-gesture. */
export function hapticSelection() {
    fire(() => One.Haptics.selection())
}

/** A completed operation the user should feel land (a successful drop). */
export function hapticSuccess() {
    fire(() => One.Haptics.notification('success'))
}
