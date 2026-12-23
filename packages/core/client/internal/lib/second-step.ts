import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { SignInError, signInStep } from '@tinycld/core/client/lib/auth'

/**
 * `signInStep` for the step after the password. The server waits some minutes for it. After that the password form comes
 * back at once, and takes the message of this step off the screen. So the message goes to the password form.
 */
export async function secondStep<T>(work: Parameters<typeof signInStep<T>>[0]): Promise<T> {
    try {
        return await signInStep(work)
    } catch (error) {
        if (error instanceof SignInError && error.code === 'pending_expired') {
            useSignInNoticeStore.getState().setNotice(error.message)
        }
        throw error
    }
}
