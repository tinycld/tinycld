import type { Auth } from '@ferrobase/client/auth'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { tellAtSignIn } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
import { useDb } from '@tinycld/core/client/lib/data-context'
import {
    currentSession,
    isSigningIn,
    signOutOf,
    subscribeUsers,
} from '@tinycld/core/client/lib/session'

const WAITING =
    'This device is signed out. The server did not confirm yet that the other devices are signed out.'
const ENDED = 'You are signed out on each device.'
const NOT_ENDED =
    'This device is signed out. The other devices can still be signed in, because the server did not confirm it. Sign in and try again.'

/** Tells the user `userId` in the app, now or after the next sign-in. After the sign-in of another user it is too late. */
function tellInApp(url: string, userId: string): void {
    let isDone = false
    let stop = () => {}
    stop = subscribeUsers((changedUrl, signedInId) => {
        if (isDone || changedUrl !== url || signedInId === null) return
        isDone = true
        stop()
        if (signedInId !== userId || currentSession()?.url !== url) return
        showErrorNotice({
            title: 'The server did not confirm that your other devices are signed out',
            body: 'Look at Signed-in devices.',
            operation: 'core.session.sign-out',
        })
    })
    // The first call comes before `subscribeUsers` gives its answer
    if (isDone) stop()
}

/**
 * Tells on the sign-in form what the server did, as long as nobody signs in after the sign-out: from then on, the form is
 * of another sign-out. The answer gives false when nobody could read the text.
 */
function followForm(auth: Auth) {
    let isSignedOut = false
    let isOfOther = false
    const stop = auth.subscribe(() => {
        if (auth.state !== 'signedOut') {
            isOfOther ||= isSignedOut
        } else if (!isSignedOut) {
            isSignedOut = true
            tellAtSignIn(auth, WAITING)
        }
    })
    return (text: string): boolean => {
        stop()
        if (isOfOther || currentSession()?.auth !== auth) return false
        tellAtSignIn(auth, text)
        // The form takes the text away when that sign-in is done
        return !isSigningIn()
    }
}

/** This device is signed out at once. The user hears later what the server did, when the app knows it. */
export async function signOutEverywhere(auth: Auth): Promise<void> {
    const url = currentSession()?.url
    const userId = auth.user?.id
    const tellOnForm = followForm(auth)
    const { isEnded } = await signOutOf(auth, { everywhere: true })
    const hasEnded = await isEnded
    const isRead = tellOnForm(hasEnded ? ENDED : NOT_ENDED)
    if (!hasEnded && !isRead && url !== undefined && userId !== undefined) tellInApp(url, userId)
}

/** Signs the user of the screen out on each device. Null when the screen must not offer it. */
export function useSignOutEverywhere(): (() => void) | null {
    const db = useDb()
    // The server would end the sessions of the administrator, and not those of the user on the screen
    if (db === null || db.auth.impersonating !== null) return null
    // A screen of a user who is gone must not sign out the next one
    return () => {
        if (!db.isClosed) void signOutEverywhere(db.auth)
    }
}
