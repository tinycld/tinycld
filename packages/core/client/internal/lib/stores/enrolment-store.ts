import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { secondEnrolStep } from '@tinycld/core/client/internal/lib/second-step'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { showSignInNotice } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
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

/** How many times a setup ended before the user had the codes. An answer that comes after that is for no open step. */
let leaves = 0

/** Asks for the secret of a new authenticator app. */
export async function newEnrolmentSecret() {
    const setup = await secondEnrolStep(auth => auth.startMfaEnrol()).catch(error => {
        // The step is gone: the server can have taken a code whose answer was lost
        if (currentSession()?.auth.state === 'signedOut') leaveEnrolment()
        throw error
    })
    // The server refuses a new secret when the second factor is on, so it took no code
    useEnrolmentStore.setState({ isAnswerLost: false })
    return setup
}

const sendFirstCode = (code: string, hasLeft: () => boolean) =>
    secondEnrolStep(async auth => {
        // Before the request: the sign-in is there before its answer. And in the step: a late call that the step refuses
        // must not touch the codes of the next user.
        useEnrolmentStore.setState({ isEnrolling: true })
        try {
            return await auth.confirmMfaEnrol(code)
        } catch (error) {
            if (!hasLeft()) useEnrolmentStore.setState({ isEnrolling: false })
            throw error
        }
    })

const ANSWER_LOST =
    'Two-step verification may be on already: the answer of the server did not arrive. Sign in again. If the sign-in asks for a code, use your authenticator app. Then go to Settings → Security and select “New recovery codes”.'

/** The answer came after all, and the notice is not true any more. */
function clearAnswerLost(): void {
    const { notice, clear } = useSignInNoticeStore.getState()
    if (notice === ANSWER_LOST) clear()
}

/**
 * Ends the setup before the user has the codes. The sign-in form tells how to get them when they can be lost: also when a
 * code is on its way, because nobody shows its answer.
 */
export function leaveEnrolment(): void {
    const { isAnswerLost, isEnrolling } = useEnrolmentStore.getState()
    leaves += 1
    endEnrolment()
    if (isAnswerLost || isEnrolling) showSignInNotice(ANSWER_LOST)
}

const hasCode = (error: unknown, code: string) =>
    error instanceof SignInError && error.code === code

/**
 * The user left the step, and the store can have the next setup. When the next sign-in is at work or done, nobody reads a
 * notice now, and the next sign-out would show it.
 */
function afterLateFailure(error: unknown): void {
    const state = currentSession()?.auth.state
    // While the sign-out runs, the sign-in form comes, and the notice is still for it
    const isNextSignIn = state === 'pending' || state === 'signedIn'
    if (isNextSignIn || hasCode(error, 'invalid_code')) clearAnswerLost()
    // `secondEnrolStep` wrote that the sign-in took too long
    else if (hasCode(error, 'pending_expired')) showSignInNotice(ANSWER_LOST)
}

/** The server can have taken the code of a step that failed, and only a refusal of the next code tells. */
function afterFailure(error: unknown): void {
    if (isAnswerLost(error)) useEnrolmentStore.setState({ isAnswerLost: true })
    else if (hasCode(error, 'invalid_code')) endEnrolment()
    // The step is gone, so the sign-in form is on the screen
    if (currentSession()?.auth.state === 'signedOut') leaveEnrolment()
}

/** Sends the first code of the new authenticator app, which ends the sign-in. */
export async function confirmEnrolment(code: string): Promise<void> {
    const leavesBefore = leaves
    const hasLeft = () => leaves !== leavesBefore
    const { recoveryCodes, sessionError } = await sendFirstCode(code, hasLeft).catch(error => {
        if (hasLeft()) afterLateFailure(error)
        else afterFailure(error)
        throw error
    })
    clearAnswerLost()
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
