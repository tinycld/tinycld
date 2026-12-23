/** Runs `work` when it has a place. It rejects with no run of `work` when `signal` aborts before that. */
export type WorkQueue = <T>(signal: AbortSignal, work: () => Promise<T>) => Promise<T>

/** At most `limit` works run at the same time, and the others wait in the order of the calls. */
export function createWorkQueue(limit: number): WorkQueue {
    let free = limit
    const waiting = new Set<() => void>()

    const takePlace = (signal: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
            const cancel = () => {
                waiting.delete(start)
                reject(new Error('The signal ended the wait in the queue'))
            }
            const start = () => {
                waiting.delete(start)
                signal.removeEventListener('abort', cancel)
                resolve()
            }
            if (signal.aborted) {
                cancel()
            } else if (free > 0) {
                free -= 1
                resolve()
            } else {
                waiting.add(start)
                signal.addEventListener('abort', cancel, { once: true })
            }
        })

    // The place goes from hand to hand, so a new call cannot take it before the first one that waits
    function givePlace(): void {
        const [next] = waiting
        if (next === undefined) free += 1
        else next()
    }

    return async (signal, work) => {
        await takePlace(signal)
        try {
            return await work()
        } finally {
            givePlace()
        }
    }
}
