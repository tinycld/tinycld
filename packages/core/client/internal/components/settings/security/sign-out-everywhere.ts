import type { Auth } from '@ferrobase/client/auth'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { onOtherTabChange } from '@tinycld/core/client/internal/lib/other-tabs'
import { tellAtSignIn } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
import { whenPageShows } from '@tinycld/core/client/internal/lib/when-page-shows'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { log } from '@tinycld/core/client/lib/logger'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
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

interface Press {
    number: number
    /** The time of the press, which another tab can compare with its own. */
    at: number
    url: string
    userId: string
}

let presses = 0
/** The last press of each user that the server confirmed. It ended the sessions of each press before it too. */
const confirmed = new Map<string, number>()

const ownerOf = ({ url, userId }: Press) => `${url} ${userId}`
/** The time of the last confirmed press of each user in another tab of the browser. */
const confirmedElsewhere = new Map<string, number>()
/** Only for the event in the other tabs: the key is removed at once, so no user id stays on the device. */
const TOLD_KEY = 'tinycld_signed_out_everywhere'

onOtherTabChange((key, value) => {
    if (key !== TOLD_KEY || value === null) return
    const [owner, at] = JSON.parse(value) as [string, number]
    confirmedElsewhere.set(owner, Math.max(at, confirmedElsewhere.get(owner) ?? 0))
})

function noteConfirmed(press: Press): void {
    const owner = ownerOf(press)
    confirmed.set(owner, Math.max(press.number, confirmed.get(owner) ?? 0))
    try {
        getKeyValueStorage().setItem(TOLD_KEY, JSON.stringify([owner, press.at]))
        getKeyValueStorage().removeItem(TOLD_KEY)
    } catch (error) {
        log.warn('core.session.sign-out', 'the other tabs do not learn of the sign-out', { error })
    }
}

/** Whether the server confirmed a press after this one, of this tab or of another one. */
const isConfirmedSince = (press: Press) =>
    (confirmed.get(ownerOf(press)) ?? 0) > press.number ||
    (confirmedElsewhere.get(ownerOf(press)) ?? 0) > press.at

const isShowing = ({ url, userId }: Press) =>
    currentSession()?.url === url && currentSession()?.auth.user?.id === userId

function showFailure(press: Press): void {
    // Here and not before: the server can confirm a later press while this one waits for the sign-in or for the page
    if (isConfirmedSince(press)) return
    showErrorNotice({
        title: 'The server did not confirm that your other devices are signed out',
        body: 'Look at Signed-in devices.',
        operation: 'core.session.sign-out',
        action: {
            label: 'Open Signed-in devices',
            onPress: () => openPage(appHref('settings/security')),
        },
    })
}

/** Tells the user of `press` in the app, now or after the next sign-in. After the sign-in of another user it is too late. */
function tellInApp(press: Press): void {
    let isDone = false
    let isWaiting = false
    let stop = () => {}
    const end = () => {
        isDone = true
        stop()
    }
    const show = () => {
        isWaiting = false
        // Signed out again while the page was hidden: the next sign-in tells
        if (isDone || !isShowing(press)) return
        end()
        showFailure(press)
    }
    stop = subscribeUsers((url, signedInId) => {
        if (isDone || url !== press.url || signedInId === null) return
        if (signedInId !== press.userId) return end()
        if (isWaiting) return
        isWaiting = true
        whenPageShows(show)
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
    presses += 1
    const url = currentSession()?.url ?? ''
    const press = { number: presses, at: Date.now(), url, userId: auth.user?.id ?? '' }
    const tellOnForm = followForm(auth)
    const { isEnded, wasStopped } = await signOutOf(auth, { everywhere: true })
    const hasEnded = await isEnded
    if (hasEnded) noteConfirmed(press)
    const isRead = tellOnForm(hasEnded ? ENDED : NOT_ENDED)
    // A sign-in stopped the request. When it works, it takes the form away, also when it is in another tab
    if (!hasEnded && (!isRead || (await wasStopped))) tellInApp(press)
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
