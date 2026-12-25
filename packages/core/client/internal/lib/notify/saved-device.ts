import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { onBeforeSignOut } from '@tinycld/core/client/internal/lib/sign-out-steps'
import { isRecord } from '@tinycld/core/client/lib/errors'

const KEY = 'tinycld_push_devices'

/** The row of this phone on one server. */
export interface SavedDevice {
    user: string
    id: string
}

/** By the origin of the server. A phone has one user on each server. */
function readAll(): Record<string, SavedDevice> {
    let saved: unknown
    try {
        saved = JSON.parse(getKeyValueStorage().getItem(KEY) ?? '{}')
    } catch {
        return {}
    }
    const devices: Record<string, SavedDevice> = {}
    for (const [url, entry] of Object.entries(isRecord(saved) ? saved : {})) {
        if (!isRecord(entry)) continue
        const { user, id } = entry
        if (typeof user === 'string' && typeof id === 'string') devices[url] = { user, id }
    }
    return devices
}

const writeAll = (devices: Record<string, SavedDevice>) =>
    getKeyValueStorage().setItem(KEY, JSON.stringify(devices))

export const savedDevice = (url: string): SavedDevice | undefined => readAll()[url]

export function saveDevice(url: string, device: SavedDevice): void {
    writeAll({ ...readAll(), [url]: device })
}

export function forgetDevice(url: string): void {
    const { [url]: old, ...others } = readAll()
    if (old) writeAll(others)
}

/**
 * Removes the row of this phone before a sign-out: Ferrobase keeps it when the session ends (G129), and the phone would
 * show the pushes of a user who is gone. With no network the row stays, until another user of the server registers the
 * phone, or until the push service refuses its token. `whenFree` waits for a registration that is on its way.
 */
export function removeAtSignOut(
    whenFree: (url: string, work: () => Promise<void>) => Promise<void>,
    onLeave: (url: string) => void
): void {
    onBeforeSignOut((auth, url) => {
        onLeave(url)
        return whenFree(url, async () => {
            const saved = savedDevice(url)
            if (saved === undefined) return
            // A server that is not on the screen can have no answer yet about its user
            if (auth.state === 'unknown') await auth.start()
            if (auth.user?.id !== saved.user) return
            await auth.push.removeDevice(saved.id)
        })
    })
}
