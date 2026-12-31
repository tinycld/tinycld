// A report open on screen runs again when a collection it reads changes. Change
// signals come in bursts (a posted entry writes several rows), so the scheduler
// waits for quiet; a signal that arrives while a run is in flight queues one more
// run after it, so the figures shown are never older than the last change. After a
// run it rests for as long as the run took, so a large report over a busy
// collection does not keep the server at work all the time.

export const RERUN_DELAY_MS = 250

/** The server ends a run after about this time. A longer run waited for the network, which is no work of the server. */
const MOST_REST_MS = 10_000

export interface RerunScheduler {
    signal(): void
    dispose(): void
}

export function createRerunScheduler(input: {
    delayMs: number
    run: () => Promise<void>
    onError: (error: unknown) => void
}): RerunScheduler {
    let timer: ReturnType<typeof setTimeout> | null = null
    let running = false
    let queued = false
    let disposed = false
    let restUntil = 0

    const arm = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(start, Math.max(input.delayMs, restUntil - performance.now()))
    }

    function start() {
        timer = null
        running = true
        const startedAt = performance.now()
        input
            .run()
            .catch(input.onError)
            .finally(() => {
                running = false
                const endedAt = performance.now()
                restUntil = endedAt + Math.min(endedAt - startedAt, MOST_REST_MS)
                if (queued && !disposed) {
                    queued = false
                    arm()
                }
            })
    }

    return {
        signal() {
            if (disposed) return
            if (running) {
                queued = true
                return
            }
            arm()
        },
        dispose() {
            disposed = true
            if (timer) clearTimeout(timer)
            timer = null
        },
    }
}
