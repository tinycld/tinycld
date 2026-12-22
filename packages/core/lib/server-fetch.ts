import { FerrobaseError } from '@ferrobase/client'
import { isRecord } from '@tinycld/core/lib/errors'
import { currentSession, type Session } from '@tinycld/core/lib/session'
import { recordServerResult } from '@tinycld/core/lib/stores/connectivity-store'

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

const MAX_READ_ONLY_RETRIES = 3
const DEFAULT_RETRY_AFTER_MS = 2_000
const MAX_RETRY_AFTER_MS = 10_000

function retryAfterMs(header: string | null): number {
    const seconds = Number(header)
    if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_AFTER_MS
    return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS)
}

/** The server refuses each write for a short time, for example during an update, and it did not run this one. */
async function isReadOnly(response: Response): Promise<boolean> {
    if (response.status !== 503) return false
    const body: unknown = await response
        .clone()
        .json()
        .catch(() => null)
    return (body as { error?: { code?: unknown } } | null)?.error?.code === 'read_only'
}

/** Ends early when the caller cancels. */
const wait = (ms: number, signal?: AbortSignal | null) =>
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

async function send(auth: Session['auth'], path: string, init?: RequestInit): Promise<Response> {
    try {
        const response = await auth.fetch(path, init)
        const isUnreached = isUnreachedStatus(response.status)
        recordServerResult(
            isUnreached ? new FerrobaseError('offline', 'A proxy did not reach the server') : null
        )
        return response
    } catch (error) {
        recordServerResult(error, init?.signal)
        // An error of Ferrobase has its own code, and an abort is the choice of the caller
        if (error instanceof FerrobaseError || init?.signal?.aborted) throw error
        throw new ServerUnreachableError(error)
    }
}

/**
 * `fetch` for a route of a package on the current server, as the signed-in user. `path` starts with `/`. With no user it
 * rejects with the code `signed_out`. It sends a request again that the server refused because it is read-only for a
 * short time. It does not reject for an error status: the caller reads `response.ok`.
 *
 *     const response = await serverFetch('/api/pkg/notes/export', { method: 'POST' })
 */
export async function serverFetch(path: string, init?: RequestInit): Promise<Response> {
    const auth = currentSession()?.auth
    if (auth === undefined) throw new FerrobaseError('signed_out', 'No server is chosen')
    const userId = auth.user?.id
    // A request of one user must not go out again as another one
    const isSameUser = () => currentSession()?.auth === auth && auth.user?.id === userId
    // A stream can be read only one time. React Native has no global `ReadableStream` to compare with.
    const canRepeat = !(isRecord(init?.body) && 'getReader' in init.body)

    let response = await send(auth, path, init)
    for (let retry = 0; retry < MAX_READ_ONLY_RETRIES; retry++) {
        if (!canRepeat || !(await isReadOnly(response))) break
        await wait(retryAfterMs(response.headers.get('Retry-After')), init?.signal)
        if (init?.signal?.aborted || !isSameUser()) break
        response = await send(auth, path, init)
    }
    return response
}
