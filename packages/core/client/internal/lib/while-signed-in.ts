import { currentDb } from '@tinycld/core/client/lib/data'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'

/**
 * Runs `work` with a signal that aborts at the end of the session. The next user of the device must not get the file of
 * the last one, and also no message about it: at such an end this resolves. With no user, the signal never aborts.
 */
export async function whileSignedIn(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const signal = currentDb()?.closed ?? new AbortController().signal
    try {
        await work(signal)
    } catch (error) {
        if (!signal.aborted && !isSessionEnd(error)) throw error
    }
}
