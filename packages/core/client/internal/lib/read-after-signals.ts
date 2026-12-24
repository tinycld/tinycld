interface ReadAfterSignals {
    /** Waits for a read that runs already, or ends it: its answer can be older than the signal. */
    settle: () => Promise<unknown>
    /** Neither of the two rejects. */
    read: () => Promise<unknown>
    /** Signals that come in this time give one read. */
    collectMs: number
    /** The shortest time from the end of a read to the next one. */
    restMs?: number
}

/**
 * Reads again a short time after a signal that the data is old. One read runs at a time, and a signal during a read gives
 * one more read after it.
 */
export function readAfterSignals({ settle, read, collectMs, restMs = 0 }: ReadAfterSignals) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let isReading = false
    let isOld = false
    let isStopped = false
    let restEnd = 0

    async function readNow() {
        await settle()
        // Another reader of the same data can have started since then
        if (isStopped) return
        isOld = false
        await read()
        restEnd = Date.now() + restMs
    }

    function schedule() {
        if (timer !== undefined || isReading || isStopped) return
        const waitMs = Math.max(collectMs, restEnd - Date.now())
        timer = setTimeout(async () => {
            timer = undefined
            isReading = true
            await readNow()
            isReading = false
            if (isOld) schedule()
        }, waitMs)
    }

    return {
        signal() {
            isOld = true
            schedule()
        },
        stop() {
            isStopped = true
            clearTimeout(timer)
        },
    }
}
