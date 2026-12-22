import { type Auth, createAuth, memoryStorage, type TokenStorage } from '@ferrobase/client/auth'
import { getKeyValueStorage } from '@tinycld/core/lib/key-value-storage'
import { log } from '@tinycld/core/lib/logger'
import { pageOrigin } from '@tinycld/core/lib/page-origin'
import { getResolvedAddress, subscribeResolvedAddress } from '@tinycld/core/lib/server-address'
import { normalizeAddress } from '@tinycld/core/lib/server-origin'
import { removeServer } from '@tinycld/core/lib/servers'
import { tokenStorage } from '@tinycld/core/lib/token-storage'

/** The user of one server on this device. */
export interface Session {
    /** The origin of the server. */
    readonly url: string
    readonly auth: Auth
    /** Ends the use of this object. It is no sign-out: the next session of the same server has the same user. */
    close(): Promise<void>
}

// The waits before the start asks again, while the server cannot be reached. The last one repeats.
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000]

// The id of the last user and the mark of a sign-out, which are no secrets. Ferrobase takes `localStorage` by itself,
// but it has none on native, and it throws in a browser that blocks site data.
function plainStorage(): TokenStorage {
    try {
        const store = getKeyValueStorage()
        return {
            get: async key => store.getItem(key),
            set: async (key, value) =>
                value === null ? store.removeItem(key) : store.setItem(key, value),
        }
    } catch {
        return memoryStorage()
    }
}

const authOf = (url: string, storage: TokenStorage) =>
    createAuth({ url, storage, plainStorage: plainStorage() })

/**
 * Opens the session of a server and asks the server for the user of the last one. `auth.state` is `unknown` until the
 * server answers. With no network it asks again until it gets an answer or the session closes.
 */
export function openSession(options: { url: string; storage: TokenStorage }): Session {
    const url = normalizeAddress(options.url)
    if (url === null) throw new Error('That is not a server address.')
    const auth = authOf(url, options.storage)
    let isClosed = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function start(attempt: number): Promise<void> {
        try {
            await auth.start()
        } catch (error) {
            // Not a failure of the network, which `start` does not throw. One line, not one for each attempt.
            if (attempt === 0) log.error('core.session.start', error)
        }
        if (isClosed || auth.state !== 'unknown') return
        const delay = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]
        timer = setTimeout(() => {
            running = start(attempt + 1)
        }, delay)
    }
    let running = start(0)

    return {
        url,
        auth,
        close() {
            isClosed = true
            clearTimeout(timer)
            // A start that runs can get a new token, which must be in the store before the next session reads it
            return running
        },
    }
}

let current: Session | null = null
const listeners = new Set<() => void>()

function followAddress(): void {
    const url = getResolvedAddress()
    if (url === (current?.url ?? null)) return
    void current?.close()
    current = url === null ? null : openSession({ url, storage: tokenStorage })
    for (const listener of listeners) listener()
}

/** The session of the server that this app talks to. Null on native before the user chose a server. */
export const currentSession = (): Session | null => current

/** Calls `listener` when another session becomes the current one. A sign-in is a change of `session.auth`. */
export function subscribeSession(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** Ends the session of `auth` on this device and on the server. It never waits for the network and never rejects. */
export async function signOutOf(auth: Auth): Promise<void> {
    const { server, storage } = await auth.signOut()
    void server.then(({ error }) => {
        if (error === null) return
        const { code, message } = error
        log.warn('core.session.sign-out', 'the server did not end the session', { code, message })
    })
    const { error } = await storage
    if (error) log.error('core.session.sign-out', error)
}

/**
 * Signs the user out of a saved server and takes the server from the list. When it was the active server of the native
 * app, the last other server becomes active. A web page can sign out only of its own server.
 */
export async function forgetServer(address: string): Promise<void> {
    const url = normalizeAddress(address)
    if (url === null) return
    if (current?.url === url) await signOutOf(current.auth)
    else if (pageOrigin() === null) await signOutOf(authOf(url, tokenStorage))
    removeServer(url)
}

followAddress()
subscribeResolvedAddress(followAddress)
