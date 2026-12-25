import type { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { log } from '@tinycld/core/client/lib/logger'

// The interim of G129, for native only: Ferrobase keeps the push devices of a session that ends, and the phone would
// show the pushes of a user who is gone. When Ferrobase deletes them itself, remove this file with its test, its use in
// `session-fetch.native.ts`, `leave-server.ts` with `leaveServer`, and `leaving` in `device-notifications.ts`.
//
// It is in the `fetch` of the session, and not before `auth.signOut()`: the user is signed out at once, and only the
// request that ends the session waits. The device stays on the server when the app closes in that time, when the network
// is gone, and when the app had no access token: a renewal here could use up the refresh token of the sign-out.

/** Shorter than the 30 s that Ferrobase gives the whole request. */
export const REMOVAL_MS = 10_000

const SIGN_OUT = '/api/auth/sign-out'

type Send = typeof progressFetch
type Work = (origin: string, remove: (id: string) => Promise<void>) => Promise<void>

let removeDevices: Work | null = null

/** `work` gets the server whose user signed out, and calls `remove` for each device of that user on this phone. */
export function removeDevicesBeforeSignOut(work: Work): void {
    removeDevices = work
}

/** `send` that first removes the devices, for the request that ends a session. That request always goes out as it is. */
export function withDeviceRemoval(send: Send): Send {
    return async (input, init) => {
        const bearer = new Headers(init?.headers).get('authorization')
        if (removeDevices !== null && bearer !== null && init?.method === 'POST') {
            const { origin } = new URL(String(input))
            if (input === origin + SIGN_OUT) await runWork(removeDevices, { send, origin, bearer })
        }
        return send(input, init)
    }
}

interface Ending {
    send: Send
    origin: string
    bearer: string
}

const runWork = (work: Work, { send, origin, bearer }: Ending) =>
    inRemovalTime(signal =>
        work(origin, id => {
            const headers = { authorization: bearer }
            return sendRemoval(
                (path, init) => send(origin + path, { ...init, headers }),
                id,
                signal
            )
        })
    )

/** `send` gets the path of the server. A row that is gone already is no error. */
export async function sendRemoval(
    send: (path: string, init: RequestInit) => Promise<Response>,
    id: string,
    signal: AbortSignal
): Promise<void> {
    signal.throwIfAborted()
    const path = `/api/push/devices/${encodeURIComponent(id)}`
    const { ok, status } = await send(path, { method: 'DELETE', signal })
    if (!ok && status !== 404) throw new DOMException(`status ${status}`, 'RefusedError')
}

/** Never rejects, and ends after `REMOVAL_MS` at the latest. `signal` then aborts. */
export async function inRemovalTime(
    work: (signal: AbortSignal) => Promise<unknown>
): Promise<void> {
    const cut = new AbortController()
    const run = async () => {
        try {
            await work(cut.signal)
        } catch (error) {
            // Only the name: the message can have a value of the request in it
            const { name } = error as { name?: string }
            log.warn('core.notify.sign-out', 'the phone stays registered', { name })
        }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>(resolve => {
        timer = setTimeout(() => {
            cut.abort()
            resolve()
        }, REMOVAL_MS)
    })
    await Promise.race([run(), limit])
    clearTimeout(timer)
}
