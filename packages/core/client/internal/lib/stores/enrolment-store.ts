import { secondEnrolStep } from '@tinycld/core/client/internal/lib/second-step'
import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface EnrolmentState {
    /** From the first code of the user until the user has the recovery codes. The app must not open before that. */
    isEnrolling: boolean
    /** Empty until the server took the code. The server gives them one time only. */
    recoveryCodes: string[]
    /**
     * The second factor is on, but this device did not keep the session: a store failed, or a sign-out came meanwhile.
     * The user needs the codes all the same, and then signs in again.
     */
    mustSignInAgain: boolean
}

/** The setup of a second factor that a sign-in requires. The user is signed in before the codes are on the screen. */
export const useEnrolmentStore = create<EnrolmentState>()(() => ({
    isEnrolling: false,
    recoveryCodes: [],
    mustSignInAgain: false,
}))

// The codes of one user must not show to the next one
resetOnUserChange(useEnrolmentStore)

export const endEnrolment = () => useEnrolmentStore.setState(useEnrolmentStore.getInitialState())

/** Asks for the secret of a new authenticator app. */
export const newEnrolmentSecret = () => secondEnrolStep(auth => auth.startMfaEnrol())

/** Sends the first code of the new authenticator app, which ends the sign-in. */
export async function confirmEnrolment(code: string): Promise<void> {
    const { recoveryCodes, sessionError } = await secondEnrolStep(async auth => {
        // Before the request: the sign-in is there before its answer. And in the step: a late call that the step refuses
        // must not touch the codes of the next user.
        useEnrolmentStore.setState({ isEnrolling: true })
        try {
            return await auth.confirmMfaEnrol(code)
        } catch (error) {
            endEnrolment()
            throw error
        }
    })
    if (sessionError === undefined) {
        useEnrolmentStore.setState({ recoveryCodes })
        return
    }
    log.warn('core.auth.enrolment', 'this device did not keep the session', {
        code: sessionError.code,
    })
    // Not enrolling any more: who signs in now can be another user, and gets the app, not these codes
    useEnrolmentStore.setState({ isEnrolling: false, recoveryCodes, mustSignInAgain: true })
}
