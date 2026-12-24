import type { Auth } from '@ferrobase/client/auth'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import {
    currentSession,
    subscribeSession,
    subscribeTabSignOuts,
    subscribeUsers,
} from '@tinycld/core/client/lib/session'
import { AccessibilityInfo, Platform } from 'react-native'

/** The server does not tell the app why a session ended. The next sign-in tells it: "This account is disabled." */
const SESSION_ENDED =
    'Your session ended, so you are signed out. Sign in again. If this does not work, an administrator can have disabled or removed your account.'

/** The servers that ended the session of their user. A native app has more than one server. */
const ended = new Set<string>()

/** The notice is for the form of the server that is on the screen. */
function showNotice(): void {
    const url = currentSession()?.url
    const isEnded = url !== undefined && ended.has(url)
    const { notice, setNotice, clear } = useSignInNoticeStore.getState()
    if (!isEnded && notice === SESSION_ENDED) clear()
    // Another notice tells more, as after the delete of the own account
    if (!isEnded || notice !== null) return
    setNotice(SESSION_ENDED, { isUrgent: true })
    // The role `alert` of the notice is sufficient on web
    if (Platform.OS === 'web') return
    AccessibilityInfo.announceForAccessibilityWithOptions(SESSION_ENDED, { queue: true })
}

/**
 * Tells on the sign-in form that the server ended the session of an open page, as when an administrator disables the
 * account. A sign-out of the user needs no text.
 */
export function tellEndedSessions(): void {
    const last = new Map<string, { auth: Auth; userId: string }>()
    subscribeUsers((url, userId) => {
        const before = last.get(url)
        if (userId !== null) {
            ended.delete(url)
            showNotice()
            const session = currentSession()
            if (session?.url === url) last.set(url, { auth: session.auth, userId })
            return
        }
        last.delete(url)
        if (before === undefined) return
        const { auth } = before
        // Another object is there after a sign-out in another tab. A sign-out of the user clears the id of the last
        // user, and an end by the server keeps it.
        if (auth.state !== 'signedOut' || auth.lastUserId !== before.userId) return
        ended.add(url)
        showNotice()
    })
    subscribeSession(showNotice)
    // The end of the connection can come before the mark of the other tab, or after it
    subscribeTabSignOuts(() => {
        last.clear()
        ended.clear()
        showNotice()
    })
}
