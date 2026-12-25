// The reads of a list that a function of the server gives in pages, one at a time. Its answer is not live, so the screen
// says when the list is old.
import { readAfterSignals } from '@tinycld/core/client/internal/lib/read-after-signals'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'

/** Changes that come in this time give one new read. */
const COLLECT_MS = 300
/** Each open page is a call, and many changes can come in a row. */
const REST_MS = 2_000

interface Reads {
    /** Reads all open pages again. Like `next`, it gives a failure in the state of the query and does not reject. */
    all: () => Promise<unknown>
    next: () => Promise<unknown>
    /** Aborts at a sign-out. */
    closed: AbortSignal
}

/** In React Query a read stops the one that runs, so the next page or a change would be lost. */
export function createPageReader({ all, next, closed }: Reads) {
    const end = new AbortController()
    const queue = createWorkQueue(1)

    async function inTurn(work: () => Promise<unknown>) {
        try {
            await queue(end.signal, work)
        } catch (error) {
            // Work that waits at the end does not run
            if (!end.signal.aborted) throw error
        }
    }

    /** Has no effect while an earlier call waits or runs: the end of the list and a button can come many times. */
    function once(work: () => Promise<unknown>) {
        let isAsked = false
        return async () => {
            if (isAsked) return
            isAsked = true
            await inTurn(work)
            isAsked = false
        }
    }

    const { signal, stop } = readAfterSignals({
        inTurn,
        read: all,
        collectMs: COLLECT_MS,
        restMs: REST_MS,
    })
    function close() {
        end.abort()
        stop()
        closed.removeEventListener('abort', close)
    }
    // The hook can stay for a moment after a sign-out
    if (closed.aborted) close()
    else closed.addEventListener('abort', close)
    return { signal, close, readAll: once(all), readNext: once(next) }
}
