import type { Auth } from '@ferrobase/client/auth'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { currentSession } from '@tinycld/core/client/lib/session'
import { AccessibilityInfo, Platform } from 'react-native'

/** Shows a text on the sign-in form, also when the form is there already, and a screen reader says it. */
export function showSignInNotice(text: string): void {
    useSignInNoticeStore.getState().setNotice(text)
    // The role `alert` of the notice is sufficient on web
    if (Platform.OS === 'web') return
    AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
}

/**
 * Shows a text on the sign-in form after the session of `auth` ended. When the next sign-in is at work or done, nobody
 * reads a notice now, and the next sign-out would show it. The app can also show another server now, whose form must not
 * tell about this account.
 */
export function tellAtSignIn(auth: Auth, text: string): void {
    if (currentSession()?.auth !== auth || auth.state !== 'signedOut') return
    showSignInNotice(text)
}
