import { formatBytes } from '@tinycld/core/shared/lib/format-utils'

interface Counter {
    bytes: number
}

export const sumBytes = (counters: readonly Counter[]): number =>
    counters.reduce((sum, { bytes }) => sum + bytes, 0)

/**
 * The users of all pages. A user whose use became less between two reads is in both pages, and the later one has the
 * newer number.
 */
export function usersOfPages<User extends { readonly id: string }>(
    pages: readonly { readonly users: readonly User[] }[]
): User[] {
    const users = pages.flatMap(page => page.users)
    const lastPlaces = new Map(users.map(({ id }, index) => [id, index]))
    return users.filter(({ id }, index) => lastPlaces.get(id) === index)
}

/** As the server, which refuses a write that passes the limit. A limit of 0 is "no limit". */
export const isOverLimit = (bytes: number, limit: number): boolean => limit > 0 && bytes > limit

/** `formatBytes` is for a list of files and shows 0 as a dash. A sentence and a sum need the number. */
export const storageText = (bytes: number): string => (bytes === 0 ? '0 B' : formatBytes(bytes))
