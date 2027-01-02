import { FerrobaseError } from '@ferrobase/client'
import type { SessionAnswer } from '@ferrobase/client/auth'
import { fetchWithCookie } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import type { Session } from '@tinycld/core/client/lib/session'
import { UserError } from '@tinycld/core/client/lib/user-error'

/**
 * Signs the visitor in with the session that `ask` gets from a route of a package on the server of `session`. It refuses
 * with `already_signed_in` when a user is signed in, and asks nothing then: on web, the answer would replace the cookie
 * of that user. A session that the app does not take is ended.
 */
export function signInFromShare(session: Session, ask: () => Promise<Response>): Promise<void> {
    // `runSignIn`: no other `Auth` takes the place of this one until it has the answer
    return session.runSignIn(async auth => {
        // The state says nothing before the start ends
        await auth.start()
        if (auth.state === 'signedIn') {
            const text = 'You are signed in already. Sign out first, then try again.'
            throw new FerrobaseError('already_signed_in', text)
        }
        // The server did not say yet whose session this device has
        if (auth.state === 'unknown') {
            throw new ServerUnreachableError('the session of this device is not known')
        }
        const response = await ask()
        let answer: unknown
        try {
            answer = await response.json()
            // `adoptSession` checks the shape before it keeps anything, and its error has no value of the answer
            await auth.adoptSession(answer as SessionAnswer)
        } catch (error) {
            const name = error instanceof Error ? error.name : typeof error
            log.warn('core.share.sign-in', 'the app did not take a session', { error: name })
            await endSession(session.url, answer)
            throw new UserError('The sign-in did not work. Try again.')
        }
    })
}

/**
 * The server can have started a session, and set the cookie of it in this browser. The sign-out ends the session of the
 * cookie and that of the tokens of the answer, and clears the cookie.
 */
async function endSession(server: string, answer: unknown): Promise<void> {
    const { accessToken, refreshToken } = isRecord(answer) ? answer : {}
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (typeof accessToken === 'string') headers.Authorization = `Bearer ${accessToken}`
    const body = JSON.stringify(typeof refreshToken === 'string' ? { refreshToken } : {})
    const init = { method: 'POST', headers, body }
    const status = await fetchWithCookie(`${server}/api/auth/sign-out`, init).then(
        response => response.status,
        // Not the error: it can have the address
        () => 0
    )
    if (status !== 204) {
        log.warn('core.share.sign-in', 'a session that the app did not take can stay', { status })
    }
}
