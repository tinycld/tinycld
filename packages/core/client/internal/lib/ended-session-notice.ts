import type { Auth } from '@ferrobase/client/auth'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { currentSession, subscribeUsers } from '@tinycld/core/client/lib/session'

/** The server does not tell the app why a session ended. The next sign-in tells it: "This account is disabled." */
const SESSION_ENDED =
    'Your session ended, so you are signed out. Sign in again. If this does not work, an administrator can have disabled your account.'

/**
 * Tells on the sign-in form that the server ended the session of an open page, as when an administrator disables the
 * account. A sign-out of the user needs no text.
 */
export function tellEndedSessions(): void {
    let last: { auth: Auth; userId: string } | null = null
    subscribeUsers((url, userId) => {
        const session = currentSession()
        // Another server of the list, which is not on the screen
        if (session?.url !== url) return
        const { auth } = session
        const before = last
        last = userId === null ? null : { auth, userId }
        // Another object after a sign-out in another tab
        if (userId !== null || before?.auth !== auth) return
        // A sign-out of the user clears the id of the last user, and an end by the server keeps it
        const isEndedByServer = auth.state === 'signedOut' && auth.lastUserId === before.userId
        const { notice, setNotice } = useSignInNoticeStore.getState()
        // The delete of the own account has a text of its own
        if (isEndedByServer && notice === null) setNotice(SESSION_ENDED)
    })
}
