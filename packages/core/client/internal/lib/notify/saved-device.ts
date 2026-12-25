import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { z } from 'zod'

const KEY = 'tinycld_push_devices'

const SAVED_DEVICE = z.object({
    user: z.string(),
    /** The row of this phone on the server. Null: the user removed this phone, and it must not come back by itself. */
    id: z.string().nullable(),
    /** The rows of older tokens. The server still has them when their removal failed. */
    old: z.array(z.string()).optional(),
})
export type SavedDevice = z.infer<typeof SAVED_DEVICE>

/** By the origin of the server. A phone has one user on each server. */
function readAll(): Record<string, SavedDevice> {
    try {
        const text = getKeyValueStorage().getItem(KEY) ?? '{}'
        return z.record(z.string(), SAVED_DEVICE).parse(JSON.parse(text))
    } catch {
        return {}
    }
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

/** Each row that the server can have for this phone. */
export function rowsOf(device: SavedDevice | undefined): string[] {
    if (device === undefined) return []
    const { id, old = [] } = device
    return id === null ? old : [id, ...old]
}
