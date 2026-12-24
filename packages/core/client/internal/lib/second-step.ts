import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { enrolStep, SignInError, signInStep } from '@tinycld/core/client/lib/auth'
import { currentSession } from '@tinycld/core/client/lib/session'

/**
 * The server waits some minutes for the step after the password. After that the password form comes back at once, and
 * takes the message of this step off the screen. So the message goes to the password form.
 */
async function withExpiryNotice<T>(step: Promise<T>): Promise<T> {
    try {
        return await step
    } catch (error) {
        const isExpired = error instanceof SignInError && error.code === 'pending_expired'
        // A late failure can come while the next sign-in is at work or done: the next sign-out would then show the notice
        if (isExpired && currentSession()?.auth.state === 'signedOut') {
            useSignInNoticeStore.getState().setNotice(error.message)
        }
        throw error
    }
}

/** `signInStep` for the step after the password. */
export const secondStep = <T>(work: Parameters<typeof signInStep<T>>[0]): Promise<T> =>
    withExpiryNotice(signInStep(work))

/** `enrolStep` for the step after the password. */
export const secondEnrolStep = <T>(work: Parameters<typeof enrolStep<T>>[0]): Promise<T> =>
    withExpiryNotice(enrolStep(work))
