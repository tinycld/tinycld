/** The row of `core/settings` with the storage limit of each user, in bytes. With no row, or with 0, there is no limit. */
export const STORAGE_LIMIT = { app: 'core', name: 'storage_limit_bytes' } as const

/** A safe integer, because a larger number of bytes is not exact. */
export function isStorageLimit(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
