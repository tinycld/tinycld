import { FerrobaseError } from '@ferrobase/client'
import { isRecord, isSessionEnd } from '@tinycld/core/client/lib/errors'
import { currentSession, type Session } from '@tinycld/core/client/lib/session'
import { recordServerResult } from '@tinycld/core/client/lib/stores/connectivity-store'
import type { UploadProgress } from '@tinycld/core/client/lib/upload-file-types'

/**
 * A request that got no answer: the device is offline, or the server is down. A bug can throw a `TypeError` too, so the
 * error of the platform cannot tell the two apart.
 */
export class ServerUnreachableError extends Error {
    constructor(cause: unknown) {
        super(cause instanceof Error ? cause.message : String(cause), { cause })
        this.name = 'ServerUnreachableError'
    }
}

// What a proxy answers when it cannot reach the server: bad gateway, gateway timeout, and the codes of Cloudflare
const UNREACHED_STATUSES = new Set([502, 504, 521, 522, 523, 524, 530])

export const isUnreachedStatus = (status: number): boolean => UNREACHED_STATUSES.has(status)

/**
 * The error of a route that answered with an error status. Its message is that of the server, or `fallback` when the
 * answer has none: the answer of a proxy is a page. `textOf` gives another text for a code whose message is not for the
 * user.
 *
 *     if (!response.ok) throw await refusalOf(response, 'The export failed.')
 */
export async function refusalOf(
    response: Response,
    fallback: string,
    textOf?: (code: string, limit: unknown) => string | undefined
): Promise<Error> {
    const { status } = response
    if (isUnreachedStatus(status)) return new ServerUnreachableError(`status ${status}`)
    const answer: unknown = await response.json().catch(() => null)
    const error = isRecord(answer) && isRecord(answer.error) ? answer.error : {}
    const given = typeof error.code === 'string' ? error.code : 'server_error'
    // A proxy in front of the server can have a limit of its own. `write_too_large` is a 413 of the server about the
    // rows of a write, and not about the size of the request.
    const code = status === 413 && given !== 'write_too_large' ? 'too_large' : given
    const message = typeof error.message === 'string' ? error.message : fallback
    return new FerrobaseError(code, textOf?.(code, error.limit) ?? message)
}

const MAX_READ_ONLY_RETRIES = 3
const DEFAULT_RETRY_AFTER_MS = 2_000
const MAX_RETRY_AFTER_MS = 10_000

/** The wait that a `Retry-After` header asks for, but never more than 10 s. */
export function retryAfterMs(header: string | null): number {
    const seconds = Number(header)
    if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_AFTER_MS
    return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS)
}

/**
 * The server refuses each write for a short time, for example during an update. The answer does not tell whether the
 * route ran: a handler can save or send something first, and then get this refusal for a later write.
 */
async function isReadOnly(response: Response): Promise<boolean> {
    return response.status === 503 && (await refusalCodeOf(response)) === 'read_only'
}

/** The code of a refusal, or undefined for another answer. The caller can still read the body: this reads a copy. */
export async function refusalCodeOf(response: Response): Promise<unknown> {
    const body: unknown = await response
        .clone()
        .json()
        .catch(() => null)
    return isRecord(body) && isRecord(body.error) ? body.error.code : undefined
}

/** Ends early when the caller cancels. */
export const wait = (ms: number, signal?: AbortSignal | null) =>
    new Promise<void>(resolve => {
        if (signal?.aborted) {
            resolve()
            return
        }
        const end = () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', end)
            resolve()
        }
        const timer = setTimeout(end, ms)
        signal?.addEventListener('abort', end)
    })

/** The user that a request goes out as. */
export interface RequestUser {
    auth: Session['auth']
    userId: string
}

/** Throws `other_user` when the user is no longer the one of the session, and `impersonating` during an impersonation. */
export function checkUser({ auth, userId }: RequestUser): void {
    const isCurrent = currentSession()?.auth === auth
    if (isCurrent && auth.user?.id === userId) return
    // The connection gives the rows of the target then, but a route would answer for the superuser
    if (isCurrent && auth.impersonating?.id === userId) {
        const text = 'You cannot do this while you act as another user.'
        throw new FerrobaseError('impersonating', text)
    }
    throw otherUser()
}

const otherUser = () =>
    new FerrobaseError('other_user', 'The user of this request is no longer signed in')

/**
 * A signal that aborts when the caller cancels, or when `auth` gets another user than `userId`. By hand, because React
 * Native has no `AbortSignal.any`.
 */
function cutAtChange({ auth, userId }: RequestUser, signal?: AbortSignal | null) {
    const controller = new AbortController()
    let isCut = false
    const stop = auth.subscribe(() => {
        if (auth.user?.id === userId) return
        isCut = true
        controller.abort()
    })
    const forward = () => controller.abort(signal?.reason)
    if (signal?.aborted) forward()
    // After an answer it stays, because the caller can also cancel while it reads the body. So the signal of a caller is
    // for one request: on one that lives longer, each request leaves a listener.
    else signal?.addEventListener('abort', forward, { once: true })
    const release = () => signal?.removeEventListener('abort', forward)
    return { signal: controller.signal, isCut: () => isCut, stop, release }
}

/** The result of `work`, but it rejects at once when `signal` aborts. For work that takes no signal. */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    let abort = () => {}
    const aborted = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason)
    })
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort)
    return Promise.race([work, aborted]).finally(() => signal.removeEventListener('abort', abort))
}

async function send(
    user: RequestUser,
    path: string,
    { isRepeatOfFailure, ...init }: SentRequest
): Promise<Response> {
    const { auth } = user
    const recordFailure = (error: unknown) => {
        if (!isRepeatOfFailure) recordServerResult(error, init.signal)
    }
    // A renewal of the token can give another user: the browser has one cookie for all tabs. The first one is before the
    // check. `auth.fetch` can renew again by itself: after a 401 `token_expired`, and when the new token is already old
    // because the clock of the device is ahead. It does not send with the token of another user: it rejects. The cut also
    // ends a request that is on the wire at a sign-out or at a change of the user, which `auth.fetch` does not.
    const cut = cutAtChange(user, init.signal)
    try {
        // The wait ends at an abort. The renewal takes no signal: it goes on, and its token is for the next request.
        await untilAborted(auth.accessToken(), cut.signal)
        checkUser(user)
        const response = await auth.fetch(path, { ...init, signal: cut.signal })
        // The answer can be there before the abort takes effect, and the abort then destroyed its body
        if (cut.isCut()) throw otherUser()
        if (isUnreachedStatus(response.status)) {
            recordFailure(new FerrobaseError('offline', 'A proxy did not reach the server'))
        } else {
            recordServerResult(null)
        }
        return response
    } catch (error) {
        cut.release()
        // Our own abort says nothing about the server. Ferrobase can also refuse the request first: while a sign-out
        // runs it says `signed_out`. The caller gets one code for each of them.
        // A new sign-in of the SAME user during the request also comes here: its `signed_out` becomes `other_user`,
        // which no screen shows, while the user is signed in. A later "sign in again" screen must handle that.
        if (cut.isCut() || isSessionEnd(error)) {
            checkUser(user)
            throw otherUser()
        }
        recordFailure(error)
        // An error of Ferrobase has its own code, and an abort is the choice of the caller
        if (error instanceof FerrobaseError || init.signal?.aborted) throw error
        throw new ServerUnreachableError(error)
    } finally {
        cut.stop()
    }
}

export interface ServerRequest extends RequestInit {
    /** The route can run two times with the same result, so a method other than `GET` and `HEAD` can go out again. */
    repeatable?: boolean
    /** For a body that is a blob. It works on web only (G20). */
    onUploadProgress?: UploadProgress
    /**
     * For a request that only asks again after one that failed, or that only prepares the next one. The two failures are
     * then the same one, and must not make the server count as down. An answer does count.
     */
    isRepeatOfFailure?: boolean
}

type SentRequest = Omit<ServerRequest, 'repeatable'>

function canRepeat({ method = 'GET', body }: RequestInit, repeatable: boolean): boolean {
    // A stream can be read only one time. React Native has no global `ReadableStream` to compare with.
    if (isRecord(body) && 'getReader' in body) return false
    return repeatable || ['GET', 'HEAD'].includes(method.toUpperCase())
}

export type ServerFetch = (path: string, request?: ServerRequest) => Promise<Response>

/**
 * `fetch` for the routes of the packages, as `user` only: it rejects with the code `other_user` when that user is no
 * longer the one of the session. A component uses `useServerFetch()`, and other code `currentDb()?.fetch`.
 *
 * `path` starts with `/`. A request that can run two times goes out again when the server is read-only for a short time.
 * It does not reject for an error status: the caller reads `response.ok`.
 */
export const serverFetchOf =
    (user: RequestUser): ServerFetch =>
    async (path, { repeatable = false, ...init } = {}) => {
        const mayRepeat = canRepeat(init, repeatable)
        let response = await send(user, path, init)
        for (let retry = 0; retry < MAX_READ_ONLY_RETRIES; retry++) {
            if (!mayRepeat || !(await isReadOnly(response))) break
            await wait(retryAfterMs(response.headers.get('Retry-After')), init.signal)
            if (init.signal?.aborted) break
            response = await send(user, path, init)
        }
        return response
    }
