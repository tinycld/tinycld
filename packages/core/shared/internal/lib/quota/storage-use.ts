import { formatBytes } from '@tinycld/core/shared/lib/format-utils'

interface Counter {
    bytes: number
}

export const sumBytes = (counters: readonly Counter[]): number =>
    counters.reduce((sum, { bytes }) => sum + bytes, 0)

/** Each user with the sum of the counters in `usage`: the largest first, then by email. */
export function usersByUse<
    User extends { readonly email?: string | null; readonly usage: readonly Counter[] },
>(users: readonly User[]) {
    return users
        .map(({ usage, ...user }) => ({ ...user, bytes: sumBytes(usage) }))
        .sort((a, b) => b.bytes - a.bytes || (a.email ?? '').localeCompare(b.email ?? ''))
}

/** As the server, which refuses a write that passes the limit. A limit of 0 is "no limit". */
export const isOverLimit = (bytes: number, limit: number): boolean => limit > 0 && bytes > limit

/** `formatBytes` is for a list of files and shows 0 as a dash. A sentence and a sum need the number. */
export const storageText = (bytes: number): string => (bytes === 0 ? '0 B' : formatBytes(bytes))
