/** For work that takes no signal. At the limit it rejects, and the work goes on with nobody that waits for it. */
export function inTime<T>(work: Promise<T>, ms: number, errorAtLimit: () => Error): Promise<T> {
    let timer: ReturnType<typeof setTimeout>
    const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(errorAtLimit()), ms)
    })
    return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

interface TimeLimit {
    ms: number
    /** The caller can abort the work. At the limit this signal stays as it is: it can be for the next try too. */
    signal: AbortSignal
    errorAtLimit: () => Error
}

/** Starts the time again, with the same limit or with `ms`. */
export type RestartLimit = (ms?: number) => void

/**
 * Runs `work` for a limited time. At the limit it rejects, also when `work` never ends. `cut` aborts at the limit and at
 * an abort of `signal`.
 */
export async function withTimeLimit<T>(
    { ms, signal, errorAtLimit }: TimeLimit,
    work: (cut: AbortSignal, restart: RestartLimit) => Promise<T>
): Promise<T> {
    const controller = new AbortController()
    const forward = () => controller.abort(signal.reason)
    let timer: ReturnType<typeof setTimeout> | undefined
    let isEnded = false
    let end = () => {}
    const atLimit = new Promise<never>((_, reject) => {
        end = () => {
            // Before the abort, whose error must not be the result
            reject(errorAtLimit())
            controller.abort()
        }
    })
    const restart: RestartLimit = (after = ms) => {
        clearTimeout(timer)
        // A request can give a late event after its end
        if (!isEnded) timer = setTimeout(end, after)
    }
    if (signal.aborted) forward()
    signal.addEventListener('abort', forward)
    restart()
    try {
        return await Promise.race([work(controller.signal, restart), atLimit])
    } finally {
        isEnded = true
        clearTimeout(timer)
        signal.removeEventListener('abort', forward)
    }
}
