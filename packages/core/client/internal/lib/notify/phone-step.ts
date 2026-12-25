import type { PermissionState } from '@tinycld/core/client/internal/lib/notify/device-permission'

/**
 * This phone on the server of the screen. `waiting`: the app asks for a token and registers. `failed`: that did not work,
 * or the server has the phone no more. `removed`: the user removed it.
 */
export type Registration = 'waiting' | 'registered' | 'failed' | 'removed'

export interface PhoneStep {
    text: string
    /** `turnOn` also tries again. */
    button?: { label: string; action: 'turnOn' | 'openSettings' }
}

export const ASK: PhoneStep = {
    text: 'Get your notifications on this phone, also when the app is closed. Your phone asks you to allow it.',
    button: { label: 'Turn on', action: 'turnOn' },
}
const BLOCKED: PhoneStep = {
    text: 'Notifications are off for this app. Only the settings of your phone can turn them on.',
    button: { label: 'Open settings', action: 'openSettings' },
}
const STEPS: Record<Registration, PhoneStep> = {
    waiting: { text: 'Your phone gets ready for your notifications…' },
    registered: { text: 'This phone shows your notifications.' },
    failed: {
        text: 'Your phone allows notifications, but it is not registered, so it gets none.',
        button: { label: 'Try again', action: 'turnOn' },
    },
    removed: {
        text: 'You removed this phone, so it gets no notifications.',
        button: { label: 'Turn on', action: 'turnOn' },
    },
}

/** What the user reads about this phone, and what they can do. Null before the app knows it. */
export function phoneStepOf(
    permission: PermissionState,
    registration: Registration
): PhoneStep | null {
    if (permission === 'unknown') return null
    if (permission === 'ask') return ASK
    if (permission === 'blocked') return BLOCKED
    return STEPS[registration]
}
