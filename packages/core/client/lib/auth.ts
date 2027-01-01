import { FerrobaseError } from '@ferrobase/client'
import type { Auth } from '@ferrobase/client/auth'
import { singleLine } from '@tinycld/core/client/internal/lib/server-text'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { errorToString, isSessionEnd, sessionEnded } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { checkUser } from '@tinycld/core/client/lib/server-fetch'
import {
    currentSession,
    DeviceStorageError,
    type SessionProblem,
    signOutOf,
    subscribeSession,
} from '@tinycld/core/client/lib/session'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useSyncExternalStore } from 'react'

export class AuthRequiredError extends Error {
    constructor(message = 'Authentication required') {
        super(message)
        this.name = 'AuthRequiredError'
    }
}

/** The signed-in user. */
export interface AuthUser {
    id: string
    name: string
    /** Null for a user that has only a username. */
    email: string | null
    role: string
}

export interface LoginResult {
    /** A text for the user, or null. */
    error: string | null
    /** The password is correct, and the server wants a second step. The token is no session, and it must not be logged. */
    pending?: { token: string; purpose: 'mfa_verify' | 'mfa_enrol' }
}

type SignedInState = { user: AuthUser; isLoggedIn: true; isInitializing: false; problem: null }
type AnonymousState = {
    user: null
    isLoggedIn: false
    /**
     * The app does not know yet if a user is signed in. With the problem `unreachable` it stays true, and with
     * `storage` it is false: the sign-in form must be open, because the stored session can be lost.
     */
    isInitializing: boolean
    problem: SessionProblem | null
}
type AuthState = SignedInState | AnonymousState

interface AuthActions {
    login: (email: string, password: string) => Promise<LoginResult>
    logout: () => void
}

/**
 * True for a request of the Ferrobase `auth` client that got no answer: `fetch` rejects with a `TypeError`, and
 * Ferrobase aborts a request that takes too long.
 */
export const isNoAnswer = (error: unknown) =>
    error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')

interface Refusal {
    text: string
    /** The field of the form that is at fault. */
    field?: string
}

/** The refusals that the user can do something about. They are no failure of the app, so they are not in the log. */
const REFUSALS: Partial<Record<string, Partial<Refusal>>> = {
    invalid_credentials: { text: 'Failed to authenticate. Check your email and your password.' },
    invalid_code: { text: 'That code is not correct. Try the next one.' },
    invalid_token: { text: 'This link is no longer valid. Ask for a new one.' },
    pending_expired: { text: 'The sign-in took too long. Sign in again.' },
    user_disabled: { text: 'This account is disabled. Ask an administrator.' },
    rate_limited: { text: 'Too many attempts. Wait some minutes and try again.' },
    // The user sees it only when the server also refuses the request after the proof of `useReauth`
    reauth_required: { text: 'The server needs a new proof that it is you. Sign in again.' },
    // The text of the server names the rule
    weak_password: { field: 'password' },
    invalid_email: { text: 'Enter a valid email address.', field: 'email' },
    // Another account has the value. The caller knows which field it is.
    conflict: {},
    // The text of the server tells the reason, and what to do
    seat_refused: {},
    // The text of the package: see `refusalTextOf`
    offboard_refused: {},
    // The text of the server has byte counts and the name of a setting. The dialogs of a delete give their own text.
    write_too_large: { text: 'This change is too large to save in one step. Nothing changed.' },
    last_owner: {
        text: 'This is the last owner. Make another person an owner first.',
    },
    transfer_target_invalid: {
        text: 'This person cannot take the work now. Choose another person.',
    },
}

/** A step of a sign-in that failed, with a text for the user. A form takes it in `handleMutationErrorsWithForm`. */
export class SignInError extends UserError {
    /** The text for each field at fault. */
    readonly errors: Record<string, string> | undefined

    constructor(
        readonly code: string,
        { text, field }: Refusal
    ) {
        super(text)
        this.name = 'SignInError'
        this.errors = field === undefined ? undefined : { [field]: text }
    }
}

/** The text of a refusal. A package that keeps a user from the delete writes its own, and tells there what to do first. */
function refusalTextOf({ code, detail, message }: FerrobaseError): string {
    const isOfPackage = code === 'offboard_refused' && typeof detail?.message === 'string'
    return isOfPackage ? singleLine(String(detail.message), 500) : singleLine(message, 200)
}

/** For an error with the code `storage`. Ferrobase itself writes the text about a store of the device that hangs. */
const isOfDevice = (error: FerrobaseError) =>
    error instanceof DeviceStorageError || error.message.startsWith('The store did not ')

function signInErrorOf(error: unknown): SignInError {
    if (isNoAnswer(error)) {
        const text = 'The server did not answer. Check your connection and try again.'
        return new SignInError('offline', { text })
    }
    if (!(error instanceof FerrobaseError)) {
        return new SignInError('unknown', { text: 'Something went wrong. Try again.' })
    }
    if (error.code === 'storage') {
        const text = isOfDevice(error)
            ? 'This device could not save the sign-in. Unlock the device and try again.'
            : 'The server could not read or save its data. Try again later.'
        return new SignInError('storage', { text })
    }
    // The server writes "a password has at least 12 characters"
    const message = refusalTextOf(error)
    const text = `${message.charAt(0).toUpperCase()}${message.slice(1)}`
    return new SignInError(error.code, { text, ...REFUSALS[error.code] })
}

/**
 * The calls that need no signed-in user. The others are not here, so that `signInStep` cannot send a change of an account
 * as the user who signed in after it: `useAccountStep` and `enrolStep` have them.
 */
export type SignInAuth = Pick<
    Auth,
    | 'signIn'
    | 'verifyMfa'
    | 'requestOtp'
    | 'verifyOtp'
    | 'requestPasswordReset'
    | 'confirmPasswordReset'
    | 'confirmEmailVerification'
    | 'confirmEmailChange'
    | 'inspectInvite'
    | 'acceptInvite'
    | 'setup'
>

/**
 * Runs a step that can end in a sign-in, or that uses the token of a link, on the current server. It rejects with a
 * `SignInError`, or with the error of Ferrobase when the user changed meanwhile: `isSessionEnd` knows it, and no screen
 * shows it.
 *
 *     await signInStep(auth => auth.verifyMfa({ code }))
 */
export const signInStep = <T>(work: (auth: SignInAuth) => Promise<T>): Promise<T> => runStep(work)

/**
 * `signInStep` for the second factor that a sign-in requires. When no sign-in waits for one, Ferrobase sends these calls
 * for the signed-in user. So a call that comes late rejects with the code `other_user` and does not run `work`.
 */
export async function enrolStep<T>(
    work: (auth: Pick<Auth, 'startMfaEnrol' | 'confirmMfaEnrol'>) => Promise<T>
): Promise<T> {
    if (readPendingStep() !== 'mfa_enrol') throw sessionEnded()
    return runStep(work)
}

export type AccountStep = <T>(work: (auth: Auth) => Promise<T>) => Promise<T>

/**
 * Runs a change of the own account, as the user of the screen and never as another one: after a change of the user it
 * rejects with the code `other_user` and does not run `work`. Its other errors are those of `signInStep`. Make one call of
 * `auth` in `work`, with no wait before it. It works only below `DataProvider`.
 *
 *     const accountStep = useAccountStep()
 *     const rename = useMutation({
 *         mutationFn: (name: string) => accountStep(auth => auth.updateProfile({ name })),
 *     })
 */
export function useAccountStep(): AccountStep {
    const db = useDb()
    if (db === null) throw new Error('useAccountStep needs a DataProvider above it')
    return async work => {
        // Also when the same user signed in again: the screen of this step is gone
        if (db.isClosed) throw sessionEnded()
        checkUser(db)
        return runStep(work)
    }
}

async function runStep<T>(work: (auth: Auth) => Promise<T>): Promise<T> {
    const session = currentSession()
    if (session === null) throw new SignInError('no_server', { text: 'Choose a server first.' })
    try {
        return await session.runSignIn(work)
    } catch (error) {
        if (isSessionEnd(error)) throw error
        const failure = signInErrorOf(error)
        if (REFUSALS[failure.code] === undefined) {
            // The message of a `FerrobaseError` can have a value of the request in it
            const detail = error instanceof FerrobaseError ? { code: error.code } : { error }
            log.warn('core.auth.sign-in', 'a step of the sign-in failed', detail)
        }
        throw failure
    }
}

async function login(email: string, password: string): Promise<LoginResult> {
    try {
        const answer = await signInStep(auth => auth.signIn(email, password))
        if (!('pending' in answer)) return { error: null }
        const { token, purpose } = answer.pending
        return { error: null, pending: { token, purpose } }
    } catch (error) {
        if (isSessionEnd(error)) throw error
        return { error: errorToString(error) }
    }
}

function logout(): void {
    const session = currentSession()
    if (session) void signOutOf(session.auth)
}

// One object for each case: `useSyncExternalStore` renders again for each new object
const ANONYMOUS: AuthState = {
    user: null,
    isLoggedIn: false,
    isInitializing: false,
    problem: null,
}
const INITIALIZING: AuthState = { ...ANONYMOUS, isInitializing: true }
const UNREACHABLE: AuthState = { ...INITIALIZING, problem: 'unreachable' }
const STORAGE_FAILED: AuthState = { ...ANONYMOUS, problem: 'storage' }
let signedIn: SignedInState | null = null

function signedInState({ id, name, email, role }: AuthUser): SignedInState {
    const last = signedIn?.user
    // Each refresh of the token gives a new object for the same user, which must not render the app again
    if (
        signedIn === null ||
        last?.id !== id ||
        last.name !== name ||
        last.email !== email ||
        last.role !== role
    ) {
        const user = { id, name, email, role }
        signedIn = { user, isLoggedIn: true, isInitializing: false, problem: null }
    }
    return signedIn
}

function readAuth(): AuthState {
    const session = currentSession()
    const auth = session?.auth
    if (auth?.state === 'signedIn' && auth.user) return signedInState(auth.user)
    if (session?.problem === 'unreachable') return UNREACHABLE
    if (session?.problem === 'storage') return STORAGE_FAILED
    // `unknown` also when the last user is known: the app has no offline start, so that user must not open the shell.
    // While a sign-out runs, a new sign-in would be dropped, so the form must not show yet.
    if (auth?.state === 'unknown' || auth?.state === 'signingOut') return INITIALIZING
    return ANONYMOUS
}

function subscribeAuth(listener: () => void): () => void {
    let stop = currentSession()?.auth.subscribe(listener)
    const stopSession = subscribeSession(() => {
        stop?.()
        stop = currentSession()?.auth.subscribe(listener)
        listener()
    })
    return () => {
        stopSession()
        stop?.()
    }
}

const readPendingStep = () => currentSession()?.auth.pending?.purpose ?? null

/**
 * The second step that the server waits for after a correct password: a code (`mfa_verify`), or the setup of a second
 * factor (`mfa_enrol`). Null when it waits for none. `logout` ends the step.
 */
export const usePendingStep = () =>
    useSyncExternalStore(subscribeAuth, readPendingStep, readPendingStep)

const readSignInWaiting = () => currentSession()?.auth.signInWaiting ?? false

/**
 * True on the web while a sign-in waits for an earlier request of the sign-in: a renewal or a sign-out of this browser
 * that hangs. It stays false when the sign-in can go at once. The button that signs in says it.
 */
export const useSignInWaiting = () =>
    useSyncExternalStore(subscribeAuth, readSignInWaiting, readSignInWaiting)

/**
 * The user of the current server. It throws `AuthRequiredError` when nobody is signed in, so a caller that reads
 * `user.id` never has an empty id in a query. A caller that also works with no user gives `throwIfAnon: false`.
 */
export function useAuth(options?: { throwIfAnon: true }): SignedInState & AuthActions
export function useAuth(options: { throwIfAnon: false }): AuthState & AuthActions
export function useAuth(options?: { throwIfAnon: boolean }): AuthState & AuthActions {
    const state = useSyncExternalStore(subscribeAuth, readAuth, readAuth)
    if (!state.isLoggedIn && (options?.throwIfAnon ?? true)) throw new AuthRequiredError()
    return { ...state, login, logout }
}
