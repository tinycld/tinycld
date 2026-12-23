// The body of an upload as it is read. It fails when it is over the limit of its field, and when it comes too slowly:
// an upload holds one of the few places of the route calls of the server until its body ends.
import {
    MIN_BYTES_PER_SECOND,
    SLOW_GRACE_MS,
    STALL_MS,
} from '@tinycld/core/server/internal/forms/web/limits'

export type BodyFault = 'over_limit' | 'too_slow'

/**
 * The longest wait for the next part of a body that has `read` bytes after `waited` ms of waits: `STALL_MS` of silence,
 * or less when its average would fall under the least one. The first `SLOW_GRACE_MS` have no least average.
 */
export function longestWait(waited: number, read: number) {
    const allowed = Math.max(SLOW_GRACE_MS, (read / MIN_BYTES_PER_SECOND) * 1000)
    return Math.max(0, Math.min(STALL_MS, allowed - waited))
}

/** The next part of the body, or null when none came in `ms`. */
function readWithin(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), ms)
    })
    // A call can have only so many timers at one time, and there is one read for each part
    return Promise.race([reader.read(), late]).finally(() => clearTimeout(timer))
}

/** `body`, which fails at the first byte over `limit` or when it is too slow. Its rest is not read. */
export function watchedBody(body: ReadableStream<Uint8Array>, limit: number) {
    const reader = body.getReader()
    let read = 0
    // Only the waits for the client: the time that the server needs to store is not a fault of the client
    let waited = 0
    let fault: BodyFault | null = null
    const fail = async (controller: ReadableStreamDefaultController, found: BodyFault) => {
        fault = found
        controller.error(new Error(found))
        await reader.cancel()
    }
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const from = Date.now()
            const next = await readWithin(reader, longestWait(waited, read))
            waited += Date.now() - from
            if (next === null) return fail(controller, 'too_slow')
            if (next.done) return controller.close()
            read += next.value.byteLength
            if (read > limit) return fail(controller, 'over_limit')
            controller.enqueue(next.value)
        },
    })
    return { stream, fault: () => fault }
}
