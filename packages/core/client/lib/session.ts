import { FerrobaseError } from '@ferrobase/client'
import {
    type Auth,
    createAuth,
    memoryStorage,
    type SignedIn,
    type TokenStorage,
} from '@ferrobase/client/auth'
import { SERVER_BACK_GAP_MS } from '@tinycld/core/client/internal/lib/connection-monitor'
import { getKeyValueStorage, storedKeys } from '@tinycld/core/client/internal/lib/key-value-storage'
import { onOtherTabChange } from '@tinycld/core/client/internal/lib/other-tabs'
import { pageOrigin } from '@tinycld/core/client/internal/lib/page-origin'
import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { normalizeAddress, requireAddress } from '@tinycld/core/client/internal/lib/server-origin'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { keepUnsavedValues } from '@tinycld/core/client/internal/lib/unsaved-values'
import { log } from '@tinycld/core/client/lib/logger'
import {
    getResolvedAddress,
    probeServer,
    subscribeResolvedAddress,
} from '@tinycld/core/client/lib/server-address'
import { removeServer, type SavedServer, useServersStore } from '@tinycld/core/client/lib/servers'

/**
 * Why the user is not known yet: the server gave no usable answer, or a store of this device failed. The session tries
 * again by itself in both cases.
 */
export type SessionProblem = 'unreachable' | 'storage'

/** The user of one server on this device. */
export interface Session {
    /** The origin of the server. */
    readonly url: string
    readonly auth: Auth
    /**
     * Null while the first attempt runs, after only one failure of the key store, and when the server told who the user
     * is (also: nobody).
     */
    readonly problem: SessionProblem | null
    /**
     * Runs a step that can end in a sign-in: a password, a second factor, a provider, an invite, the first setup. Each
     * one needs it: no other `Auth` takes the place of `auth` until `work` ends, so the answer is not lost. A sign-in or a
     * sign-out in another tab takes effect after it.
     */
    runSignIn<T>(work: (auth: Auth) => Promise<T>): Promise<T>
    /** `auth.signIn` in `runSignIn`. */
    signIn(name: string, password: string): Promise<SignedIn>
    /** Stops the attempts to start. It is no sign-out: the user of the server stays signed in. */
    close(): Promise<void>
}

// The waits before the start asks again, while the user is not known. The last one repeats.
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000]
const HEALTH_TIMEOUT_MS = 3_000

/** A store of this device failed. The server also has an error with the code `storage`, for its own database. */
export class DeviceStorageError extends FerrobaseError {
    constructor(message: string) {
        super('storage', message)
    }
}

/**
 * Ferrobase takes each error that is no `FerrobaseError` for a failure of the network, and the errors of a key store
 * are none. The value can be a token, so it is taken out of the text of the error before the log gets it. A store that
 * stays locked gives one line in the log, not one for each attempt.
 */
function checkedStorage(store: TokenStorage): TokenStorage {
    let isFailing = false

    async function checked<T>(work: () => Promise<T>, value: string | null): Promise<T> {
        try {
            const result = await work()
            isFailing = false
            return result
        } catch (error) {
            const text = error instanceof Error ? error.message : String(error)
            const failure = new DeviceStorageError(value ? text.replaceAll(value, '[value]') : text)
            if (!isFailing) log.error('core.session.storage', failure)
            isFailing = true
            throw failure
        }
    }
    return {
        get: key => checked(() => store.get(key), null),
        set: (key, value) => checked(() => store.set(key, value), value),
    }
}

// The id of the last user and the mark of a sign-out, which are no secrets. Ferrobase takes `localStorage` by itself,
// but it has none on native, and it throws in a browser that blocks site data.
function plainStorage(): TokenStorage {
    try {
        const store = getKeyValueStorage()
        return {
            get: async key => store.getItem(key),
            set: async (key, value) =>
                value === null ? store.removeItem(key) : store.setItem(key, value),
        }
    } catch {
        return memoryStorage()
    }
}

const sharedPlainStorage = checkedStorage(plainStorage())
const sharedTokenStorage = keepUnsavedValues(checkedStorage(tokenStorage))

const authOf = (url: string, storage: TokenStorage): Auth =>
    createAuth({ url, storage, plainStorage: sharedPlainStorage, fetch: progressFetch })

// While a sign-in runs, no new `Auth` takes the place of the one that gets the answer
let runningSignIns = 0
// The server hash in the keys that another tab changed meanwhile. The last sign-in that ends looks at them.
let missedHash: string | null = null

/** A step that can end in a sign-in runs now. `auth.state` does not tell it before the answer. */
export const isSigningIn = (): boolean => runningSignIns > 0

async function runSignIn<T>(work: () => Promise<T>): Promise<T> {
    runningSignIns += 1
    try {
        return await work()
    } finally {
        runningSignIns -= 1
        if (runningSignIns === 0) followMissedChange()
    }
}

function followMissedChange(): void {
    if (missedHash === null) return
    const hash = missedHash
    missedHash = null
    try {
        followStoredUser(storedUser(hash))
    } catch (error) {
        // A browser can refuse its store. The result of the sign-in that ends here must reach its caller all the same.
        log.error('core.session.other-tab', error)
    }
}

/** `onChange` tells that `problem` changed. */
function sessionOf(url: string, auth: Auth, onChange: () => void): Session {
    let problem: SessionProblem | null = null
    /** Of the last attempt. `problem` is the one that the app shows. */
    let failure: SessionProblem | null = null
    // Only the first attempt calls `start`. A later `start` is the "try again" of a person: it ends the wait that the
    // client makes after failed renewals, and the server permits only some lost answers of one token. `start` can also
    // keep the failure of its read of a store. `accessToken` asks the server again, and keeps the wait.
    let hasStarted = false
    let loggedCode: string | null = null
    let isClosed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // The server did not answer the health check of a retry, and no retry got an answer since
    let wasAway = false
    let lastBackAt = Number.NEGATIVE_INFINITY

    /**
     * The request of a retry. The first retry that the server answers again after an outage ends the wait of the client:
     * the client can else wait more than a minute. Only a health check that failed counts: a server that answers it and
     * loses the answers of renewals must get no extra one. Health checks can also fail and answer in turn, so this
     * happens at most one time in a minute.
     */
    async function retryRenewal(): Promise<void> {
        const isAnswered = await probeServer(url, HEALTH_TIMEOUT_MS).then(
            () => true,
            () => false
        )
        if (isClosed) return
        const isBack = isAnswered && wasAway && Date.now() - lastBackAt >= SERVER_BACK_GAP_MS
        wasAway = !isAnswered
        if (isBack) lastBackAt = Date.now()
        await (isBack ? auth.renewNow() : auth.accessToken())
    }

    /** One attempt. The answer tells why the user is not known, when that is so after it. */
    async function attempt(): Promise<SessionProblem> {
        const isFirst = !hasStarted
        hasStarted = true
        try {
            await (isFirst ? auth.start() : retryRenewal())
        } catch (error) {
            // Ferrobase takes each other error for the network
            if (!(error instanceof FerrobaseError)) return 'unreachable'
            // One line, not one for each attempt
            if (error.code !== loggedCode) log.error('core.session.start', error)
            loggedCode = error.code
            if (error.code === 'storage') return 'storage'
        }
        return 'unreachable'
    }

    async function start(count: number): Promise<void> {
        const found = await attempt()
        if (isClosed || auth.state !== 'unknown') return
        const isRepeated = found === failure
        failure = found
        retryLater(count)
        // The sign-in form shows for `storage`. A busy phone can read its key store too late for Ferrobase one time, and
        // its user must not get the form. A store that is lost fails again.
        if (found === problem || (found === 'storage' && !isRepeated)) return
        problem = found
        onChange()
    }

    function retryLater(count: number): void {
        const delay = RETRY_MS[Math.min(count, RETRY_MS.length - 1)]
        timer = setTimeout(() => retry(count), delay)
    }

    function retry(count: number): void {
        if (auth.state !== 'unknown') return
        if (runningSignIns > 0) {
            retryLater(count)
            return
        }
        running = start(count + 1)
    }

    let running = start(0)

    return {
        url,
        auth,
        get problem() {
            return auth.state === 'unknown' ? problem : null
        },
        runSignIn: work => runSignIn(() => work(auth)),
        signIn: (name, password) => runSignIn(() => auth.signIn(name, password)),
        close() {
            isClosed = true
            clearTimeout(timer)
            return running
        },
    }
}

/**
 * Opens a session with an `Auth` of its own and asks the server for the user of the last one. `auth.state` is `unknown`
 * until the server answers. The app itself uses `currentSession()`: two sessions of one server that share a store must
 * not live at the same time. It throws a text for the user when the app refuses the address.
 */
export function openSession(options: { url: string; storage: TokenStorage }): Session {
    const url = requireAddress(options.url)
    const storage = keepUnsavedValues(checkedStorage(options.storage))
    return sessionOf(url, authOf(url, storage), () => {})
}

// One for each server, for the life of the process. A second `Auth` on one key store must never exist: the client keeps
// the calls of one key in order, and repairs a write that lands late, within one `Auth` only, so an old token of one
// could stay over the token or the sign-out of the other. Two could also refresh with one token, and the server ends a
// session whose old token comes back too often. A web page replaces its `Auth` after a change in another tab
// (`followStoredUser`): its key store stays empty, because the cookie has the token, so the two need no order.
const auths = new Map<string, Auth>()

type UserListener = (url: string, userId: string | null) => void

const userListeners = new Set<UserListener>()

/**
 * Each `Auth` that had no user when its last sign-in stopped at the second factor: it waits there, it expired, or the
 * person went back.
 */
const unfinished = new WeakSet<Auth>()

/**
 * Undefined while nobody knows it: the server did not answer yet, or a sign-in did not complete its second factor. That
 * sign-in can be of the same user, whose drafts on this device a null would remove. It tells nothing about the last user,
 * and the next complete sign-in tells who it is.
 *
 * A renewal of the session, also one that goes out again after a lost answer, changes neither the state nor the user.
 */
function userOf(auth: Auth): string | null | undefined {
    const { state, user } = auth
    if (state === 'signedIn') return user?.id ?? null
    if (state === 'unknown' || unfinished.has(auth)) return undefined
    // A user who was signed in when the sign-in of another one began: that session lives on until it ends, or until the
    // other sign-in completes
    return user !== null && state !== 'signingOut' ? undefined : null
}

function followSteps(auth: Auth): void {
    // With a user, "Back to sign in" ends a real session, so it must count as a sign-out
    if (auth.state === 'pending' && auth.user === null) unfinished.add(auth)
    else if (auth.state === 'signedIn') unfinished.delete(auth)
}

function tellUser(url: string, auth: Auth, to: Iterable<UserListener>): void {
    const userId = userOf(auth)
    // A replaced `Auth` still says who its user was
    if (userId === undefined || auths.get(url) !== auth) return
    tellEach(to, listener => listener(url, userId))
}

/** One that throws must not stop the others, or the sign-in or the sign-out that they hear of. */
function tellEach<T>(to: Iterable<T>, tell: (listener: T) => void): void {
    for (const listener of to) {
        try {
            tell(listener)
        } catch (error) {
            log.error('core.session.user', error)
        }
    }
}

/**
 * Calls `listener` with the user of each server of this device: now, and when it changes. Null means that nobody is
 * signed in: after a sign-out here or in another tab, a session that the server ended, and a server that left the list.
 * A server that has a user and is not on the screen keeps the user, so `subscribeDb` cannot tell this. A sign-in that
 * does not complete its second factor calls nothing.
 */
export function subscribeUsers(listener: UserListener): () => void {
    userListeners.add(listener)
    for (const [url, auth] of auths) tellUser(url, auth, [listener])
    return () => {
        userListeners.delete(listener)
    }
}

function share(url: string, auth: Auth): Auth {
    auths.set(url, auth)
    const tell = () => {
        followSteps(auth)
        tellUser(url, auth, [...userListeners])
    }
    auth.subscribe(tell)
    tell()
    return auth
}

const sharedAuth = (url: string): Auth =>
    auths.get(url) ?? share(url, authOf(url, sharedTokenStorage))

let current: Session | null = null
const listeners = new Set<() => void>()

function notify(): void {
    for (const listener of [...listeners]) listener()
}

const openShared = (url: string) => sessionOf(url, sharedAuth(url), notify)

function followAddress(): void {
    const url = getResolvedAddress()
    if (url === (current?.url ?? null)) return
    void current?.close()
    current = url === null ? null : openShared(url)
    notify()
}

/** The session of the server that this app talks to. Null on native before the user chose a server. */
export const currentSession = (): Session | null => current

/**
 * Calls `listener` when `currentSession()` or its `problem` changes. A new `Auth` comes with a new `Session`. A sign-in
 * or a sign-out in this tab is no such change: `session.auth` has its own `subscribe`.
 */
export function subscribeSession(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * Ends the session of `auth` on this device and on the server. With `everywhere`, the server ends each other session of
 * the user too. Each sign-out of the app goes through here. It never waits for the network and never rejects.
 *
 * `isEnded` tells later if the server did it. It is true when the server said so, and, without `everywhere`, when the
 * server refused the renewal token (`invalid_refresh`). It is false after each other refusal, and after the time-out of a
 * request with no answer. Ferrobase renews the token before the sign-out, to see whose the cookie is, so there are two
 * requests: the renewal has 25 seconds (`REFRESH_TIMEOUT_MS`) and the sign-out has 30 (`REQUEST_TIMEOUT_MS`). On web, the
 * sign-out first waits for a request of this browser that signs in, signs out or renews.
 */
export async function signOutOf(
    auth: Auth,
    { everywhere = false } = {}
): Promise<{ isEnded: Promise<boolean>; wasStopped: Promise<boolean> }> {
    const { server, storage } = await (everywhere ? auth.signOutAll() : auth.signOut())
    // A sign-in, in this tab or in another one, stops the request of a sign-out (web)
    const wasStopped = server.then(({ error }) => error?.code === 'aborted')
    const isEnded = server.then(({ serverEnded, error }) => {
        // Exact: a later version of Ferrobase can give a result that this code does not know
        // A renewal that the server refuses means that there was no session to end. That is not true for the other
        // sessions of the user
        const isGone = !everywhere && error?.code === 'invalid_refresh'
        const isConfirmed = isGone || (serverEnded === true && error === null)
        if (!isConfirmed) {
            const extra = { code: error?.code, everywhere }
            log.warn('core.session.sign-out', 'the server did not end the session', extra)
        }
        return isConfirmed
    })
    const { error } = await storage
    if (error) log.error('core.session.sign-out', error)
    return { isEnded, wasStopped }
}

/** `signOutOf` for a server that leaves the list. Nothing of its last user stays, also after an unfinished sign-in. */
async function signOutForGood(auth: Auth): Promise<void> {
    unfinished.delete(auth)
    await signOutOf(auth)
}

/**
 * Signs the user out of a saved server and takes the server from the list. When it was the active server of the native
 * app, the app has no server until the user chooses one. A web page can sign out only of its own server.
 */
export async function forgetServer(address: string): Promise<void> {
    const url = normalizeAddress(address)
    if (url === null) return
    if (pageOrigin() === null || current?.url === url) await signOutForGood(sharedAuth(url))
    removeServer(url)
}

// A full list drops its oldest server. Without this, the token of that server would stay on the device, and no list of
// the app would show it. A web page has no token of another server.
function signOutOfDropped(servers: SavedServer[], before: SavedServer[]): void {
    if (pageOrigin() !== null) return
    const kept = new Set(servers.map(({ origin }) => origin))
    for (const { origin } of before) {
        if (kept.has(origin)) continue
        const auth = sharedAuth(origin)
        // Null: nobody is signed in there, and the listeners know it
        if (userOf(auth) !== null) void signOutForGood(auth)
    }
}

const USER_KEY = 'ferrobase.user.'
const SIGNED_OUT_KEY = 'ferrobase.signedOut.'

/** The id of the user that the tabs of this browser are signed in as, or null after a sign-out. */
function storedUser(hash: string): string | null {
    const store = getKeyValueStorage()
    return store.getItem(`${SIGNED_OUT_KEY}${hash}`) === null
        ? store.getItem(`${USER_KEY}${hash}`)
        : null
}

/**
 * True when another tab of this browser is signed in as another user than `userId`. A renewal can tell this before the
 * event of that tab arrives: it then gives the other user, and `auth` looks as after an end by the server.
 */
export function isOtherTabUser(userId: string): boolean {
    if (pageOrigin() === null) return false
    try {
        // A web page has the keys of its own server only
        const key = storedKeys().find(key => key.startsWith(USER_KEY))
        if (key === undefined) return false
        const stored = storedUser(key.slice(USER_KEY.length))
        return stored !== null && stored !== userId
    } catch (error) {
        // A browser can block its store, and then no tab tells another one anything
        log.error('core.session.other-tab', error)
        return false
    }
}

const tabSignOutListeners = new Set<() => void>()

/** Calls `listener` when the user signs out in another tab, also when the server ended the session in this tab before. */
export function subscribeTabSignOuts(listener: () => void): () => void {
    tabSignOutListeners.add(listener)
    return () => {
        tabSignOutListeners.delete(listener)
    }
}

const tellTabSignOut = () => tellEach(tabSignOutListeners, listener => listener())

function followOtherTab(key: string, value: string | null): void {
    const isUserKey = key.startsWith(USER_KEY)
    if (!isUserKey && !key.startsWith(SIGNED_OUT_KEY)) return
    if (!isUserKey && value !== null) tellTabSignOut()
    if (runningSignIns > 0) missedHash = key.slice(key.lastIndexOf('.') + 1)
    else if (isUserKey) followStoredUser(value)
    // The mark goes at a sign-in, and the user comes directly after it
    else if (value !== null) followStoredUser(null)
}

// Another tab signed the user out, or signed a user in. The new `Auth` reads that in the store: after a sign-out it is
// signed out with no request. Not `signOut()`: it would end a session that the other tab has started since then.
function followStoredUser(id: string | null): void {
    if (current === null) return
    const { state, user } = current.auth
    const signsOut = id === null && (state === 'signedIn' || state === 'unknown')
    const signsIn = id !== null && id !== user?.id
    if (!signsIn && !signsOut) return

    const { url } = current
    void current.close()
    auths.delete(url)
    current = openShared(url)
    notify()
}

let isStarted = false

/** False on the web until a page that uses the session started it. */
export const isSessionStarted = (): boolean => isStarted

/**
 * Starts the session of the server of the app, one time: `currentSession()` then follows the address of the server and
 * the other tabs, and a signed-in user is refreshed. On the web each page that uses the session calls it, with
 * `WithSession`. A page that must not use it, such as the page of a form, does not: a document that loads there sends
 * no request as the signed-in user and opens no connection.
 */
export function startSession(): void {
    if (isStarted) return
    isStarted = true
    followAddress()
    subscribeResolvedAddress(followAddress)
    useServersStore.subscribe((state, before) => signOutOfDropped(state.servers, before.servers))
    onOtherTabChange(followOtherTab)
    // Also when `followAddress` found no server: a listener reads `isSessionStarted`
    notify()
}

// An app on a device, and Node, have no page of a server: no page there decides, so the session starts with the app
if (pageOrigin() === null) startSession()
