import { withinTime } from '@tinycld/core/server/internal/time-limit'

/**
 * The server ends a call at 10 s, with an answer that a client asks for again. A report that is too slow stops before that,
 * so the reader gets the reason and the client does not repeat it.
 */
export const RUN_MS = 9_000

/** Runs the work with a signal that ends its statements at the limit, and when the caller goes away. */
export async function withSignal<T>(
    { signal }: Request,
    timeMs: number,
    work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
    const end = new AbortController()
    const stop = () => end.abort(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    try {
        return await withinTime(timeMs, () => work(end.signal))
    } finally {
        signal.removeEventListener('abort', stop)
        end.abort()
    }
}
