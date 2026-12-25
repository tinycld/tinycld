import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import { allOf } from '@tinycld/core/client/internal/lib/notify/all-of'
import { sendRemoval } from '@tinycld/core/client/internal/lib/notify/remove-at-sign-out'
import { sessionFetch } from '@tinycld/core/client/internal/lib/session-fetch'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { untilAborted } from '@tinycld/core/client/lib/server-fetch'

/**
 * The saved session of a server that is not on the screen. The app has no `Auth` for it that started, or one whose token
 * is too old. Nothing else uses the session then, so no other renewal runs beside this one.
 *
 * After `signal` it writes nothing: an answer that comes late would put a token back for a server that no list shows.
 * The sign-out also works with the token from before the renewal.
 */
function savedAuth(url: string, signal: AbortSignal): Auth {
    const storage = {
        get: tokenStorage.get,
        set: async (key: string, value: string | null) => {
            if (!signal.aborted) await tokenStorage.set(key, value)
        },
    }
    return createAuth({ url, storage, plainStorage: memoryStorage(), fetch: sessionFetch })
}

interface Leaving {
    url: string
    rows: string[]
    signal: AbortSignal
    onRemoved: (row: string) => void
}

/** The interim of G129: removes the rows of this phone from a server that is not on the screen. */
export async function removeRowsFrom({ url, rows, signal, onRemoved }: Leaving): Promise<void> {
    const auth = savedAuth(url, signal)
    // `start` takes no signal. A server that gives no answer must not keep the queue of the server
    await untilAborted(auth.start(), signal)
    // With no network the state stays `unknown`. When the session is over, nobody can remove the rows
    if (auth.state !== 'signedIn') return
    await allOf(rows, async row => {
        await sendRemoval(auth.fetch, row, signal)
        onRemoved(row)
    })
}
