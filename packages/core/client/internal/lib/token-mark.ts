/**
 * A number of 53 bits that stands for a token, to know the token again without keeping it. It is no cryptographic hash:
 * React Native has none without another package. But a token has many more random bits than the mark, so many tokens
 * have the same mark and nobody can get the token back from it. The mark must not decide who has access.
 */
export function tokenMark(token: string): number {
    let high = 0xdeadbeef
    let low = 0x41c6ce57
    for (let at = 0; at < token.length; at += 1) {
        const code = token.charCodeAt(at)
        high = Math.imul(high ^ code, 2654435761)
        low = Math.imul(low ^ code, 1597334677)
    }
    high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909)
    low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909)
    return 2 ** 32 * (low & 0x1fffff) + (high >>> 0)
}
