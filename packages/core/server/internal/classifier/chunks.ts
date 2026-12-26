/**
 * How many users, or jobs to start, one transaction works for. It can hold the writer for 3 s, and each round trip of a
 * busy computer can take some of it, so the work for many users goes in several transactions.
 */
export const USERS_AT_ONCE = 10

export function chunksOf<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let start = 0; start < items.length; start += size) {
        chunks.push(items.slice(start, start + size))
    }
    return chunks
}
