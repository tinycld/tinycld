import { FerrobaseError } from '@ferrobase/client'
import { log } from '@tinycld/core/lib/logger'
import {
    currentSession,
    type SessionProblem,
    signOutOf,
    subscribeSession,
} from '@tinycld/core/lib/session'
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

// `fetch` rejects with a `TypeError`, and Ferrobase aborts a request that takes too long
const isNoAnswer = (error: unknown) =>
    error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')

function errorText(error: unknown): string {
    if (isNoAnswer(error)) {
        return 'The server did not answer. Check your connection and try again.'
    }
    if (!(error instanceof FerrobaseError)) return 'The sign-in failed. Try again.'
    if (error.code === 'invalid_credentials') {
        return 'Failed to authenticate. Check your email and your password.'
    }
    if (error.code === 'storage') {
        return 'This device could not save the sign-in. Unlock the device and try again.'
    }
    return error.message
}

async function login(email: string, password: string): Promise<LoginResult> {
    const session = currentSession()
    if (session === null) return { error: 'Choose a server first.' }
    try {
        const answer = await session.signIn(email, password)
        if (!('pending' in answer)) return { error: null }
        const { token, purpose } = answer.pending
        return { error: null, pending: { token, purpose } }
    } catch (error) {
        // A wrong password is a case of the user. Each other failure is for us too.
        if (!(error instanceof FerrobaseError && error.code === 'invalid_credentials')) {
            log.warn('core.auth.login', 'the sign-in failed', { error })
        }
        return { error: errorText(error) }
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
