import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { secondEnrolStep } from '@tinycld/core/client/internal/lib/second-step'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { log } from '@tinycld/core/client/lib/logger'
import { currentSession } from '@tinycld/core/client/lib/session'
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
    /** A code went to the server and no answer came. The second factor can be on, and the user has no recovery codes. */
    isAnswerLost: boolean
}

/** The setup of a second factor that a sign-in requires. The user is signed in before the codes are on the screen. */
export const useEnrolmentStore = create<EnrolmentState>()(() => ({
    isEnrolling: false,
    recoveryCodes: [],
    mustSignInAgain: false,
    isAnswerLost: false,
}))

// The codes of one user must not show to the next one
resetOnUserChange(useEnrolmentStore)

export const endEnrolment = () => useEnrolmentStore.setState(useEnrolmentStore.getInitialState())

/** Asks for the secret of a new authenticator app. */
export const newEnrolmentSecret = () =>
    secondEnrolStep(auth => {
        // A lost answer of the sign-in before says nothing about this one
        useEnrolmentStore.setState({ isAnswerLost: false })
        return auth.startMfaEnrol()
    })

const sendFirstCode = (code: string) =>
    secondEnrolStep(async auth => {
        // Before the request: the sign-in is there before its answer. And in the step: a late call that the step refuses
        // must not touch the codes of the next user.
        useEnrolmentStore.setState({ isEnrolling: true })
        try {
            return await auth.confirmMfaEnrol(code)
        } catch (error) {
            useEnrolmentStore.setState({ isEnrolling: false })
            throw error
        }
    })

const ANSWER_LOST =
    'Two-step verification may be on already: the answer of the server did not arrive. Sign in again. If the sign-in asks for a code, use your authenticator app. Then go to Settings → Security and select “New recovery codes”.'

/** Ends the setup before the user has the codes. The sign-in form tells how to get them when they can be lost. */
export function leaveEnrolment(): void {
    const { isAnswerLost } = useEnrolmentStore.getState()
    endEnrolment()
    if (isAnswerLost) useSignInNoticeStore.getState().setNotice(ANSWER_LOST)
}

/** The server can have taken the code of a step that failed, and only a refusal of the next code tells. */
function afterFailure(error: unknown): void {
    if (isAnswerLost(error)) useEnrolmentStore.setState({ isAnswerLost: true })
    else if (error instanceof SignInError && error.code === 'invalid_code') endEnrolment()
    // The step is gone, so the sign-in form is on the screen
    if (currentSession()?.auth.state === 'signedOut') leaveEnrolment()
}

/** Sends the first code of the new authenticator app, which ends the sign-in. */
export async function confirmEnrolment(code: string): Promise<void> {
    const { recoveryCodes, sessionError } = await sendFirstCode(code).catch(error => {
        afterFailure(error)
        throw error
    })
    if (sessionError === undefined) {
        useEnrolmentStore.setState({ recoveryCodes, isAnswerLost: false })
        return
    }
    log.warn('core.auth.enrolment', 'this device did not keep the session', {
        code: sessionError.code,
    })
    // Not enrolling any more: who signs in now can be another user, and gets the app, not these codes
    useEnrolmentStore.setState({
        ...useEnrolmentStore.getInitialState(),
        recoveryCodes,
        mustSignInAgain: true,
    })
}
