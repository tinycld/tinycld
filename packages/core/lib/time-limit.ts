import { ServerUnreachableError } from '@tinycld/core/lib/server-fetch'

export interface TimeLimit {
    /** Starts the time again. */
    restart: () => void
    /** Ends the limit, until the next `restart`. */
    stop: () => void
}

/**
 * Runs `work` for at most `ms`, or with no limit when `ms` is null. At the limit it rejects with a
 * `ServerUnreachableError`, also when `work` never ends. `cut` aborts at the limit and at an abort of `signal`, and
 * `signal` itself stays as it is: the caller can use it for the next try.
 */
export async function withTimeLimit<T>(
    ms: number | null,
    signal: AbortSignal,
    work: (cut: AbortSignal, limit: TimeLimit) => Promise<T>
): Promise<T> {
    const controller = new AbortController()
    const forward = () => controller.abort(signal.reason)
    let timer: ReturnType<typeof setTimeout> | undefined
    let end = () => {}
    const atLimit = new Promise<never>((_, reject) => {
        end = () => {
            // Before the abort, whose error must not be the result
            reject(new ServerUnreachableError('The server gave no answer in time'))
            controller.abort()
        }
    })
    const stop = () => clearTimeout(timer)
    const restart = () => {
        stop()
        if (ms !== null) timer = setTimeout(end, ms)
    }
    if (signal.aborted) forward()
    signal.addEventListener('abort', forward)
    restart()
    try {
        return await Promise.race([work(controller.signal, { restart, stop }), atLimit])
    } finally {
        stop()
        signal.removeEventListener('abort', forward)
    }
}
