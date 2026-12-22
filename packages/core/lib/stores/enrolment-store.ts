import { secondStep } from '@tinycld/core/lib/second-step'
import { create } from '@tinycld/core/lib/store'
import { resetOnUserChange } from '@tinycld/core/lib/store-reset'

interface EnrolmentState {
    /** From the first code of the user until the user has the recovery codes. The app must not open before that. */
    isEnrolling: boolean
    /** Empty until the server took the code. The server gives them one time only. */
    recoveryCodes: string[]
}

/** The setup of a second factor that a sign-in requires. The user is signed in before the codes are on the screen. */
export const useEnrolmentStore = create<EnrolmentState>()(() => ({
    isEnrolling: false,
    recoveryCodes: [],
}))

// The codes of one user must not show to the next one
resetOnUserChange(useEnrolmentStore)

export const endEnrolment = () => useEnrolmentStore.setState(useEnrolmentStore.getInitialState())

/** Sends the first code of the new authenticator app, which ends the sign-in. */
export async function confirmEnrolment(code: string): Promise<void> {
    // Before the request: the sign-in is there before its answer
    useEnrolmentStore.setState({ isEnrolling: true })
    try {
        const { recoveryCodes } = await secondStep(auth => auth.confirmMfaEnrol(code))
        useEnrolmentStore.setState({ recoveryCodes })
    } catch (error) {
        endEnrolment()
        throw error
    }
}
