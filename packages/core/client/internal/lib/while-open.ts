import type { Db } from '@tinycld/core/client/lib/data'
import { sessionEnded } from '@tinycld/core/client/lib/errors'

/**
 * Runs `work` with a signal that aborts when the caller cancels, and also in the call that closes `db`. After that the
 * result is for nobody: it can be the URL of a file of the old user. With no `db`, nobody is signed in.
 */
export async function whileOpen<T>(
    db: Db | null,
    signal: AbortSignal | undefined,
    work: (cut: AbortSignal) => Promise<T>
): Promise<T> {
    if (db?.isClosed) throw sessionEnded()
    const controller = new AbortController()
    const cut = () => controller.abort()
    if (signal?.aborted) cut()
    signal?.addEventListener('abort', cut)
    db?.closed.addEventListener('abort', cut)
    try {
        const result = await work(controller.signal)
        if (!db?.isClosed) return result
    } catch (error) {
        if (db?.isClosed) throw sessionEnded(error)
        // Each step of `work` ends in its own way at an abort
        if (signal?.aborted) throw signal.reason
        throw error
    } finally {
        signal?.removeEventListener('abort', cut)
        db?.closed.removeEventListener('abort', cut)
    }
    throw sessionEnded()
}
