import type { PowChallenge, PowProof } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { digest as sha256 } from 'lib0/hash/sha256'
import { Platform } from 'react-native'

const toHex = (bytes: Uint8Array) =>
    Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')

export async function subtleDigest(s: string): Promise<string> {
    if (Platform.OS !== 'web') return jsDigest(s)
    return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
}

/** Pure JS SHA-256 for React Native, which has no crypto.subtle. */
export async function jsDigest(s: string): Promise<string> {
    return toHex(sha256(new TextEncoder().encode(s)))
}

// On the web, Web Crypto is faster; the capability check makes sure it exists.
const defaultDigest = () => (Platform.OS === 'web' ? subtleDigest : jsDigest)

const nextTick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/**
 * Finds n with sha256(salt + n) == challenge. Hashes a batch in parallel and
 * yields between batches so the page stays responsive; Metro has no Web Worker
 * set up, so it runs on the main thread.
 */
export async function solveChallenge(
    c: PowChallenge,
    opts: { batch?: number; digest?: (s: string) => Promise<string> } = {}
): Promise<PowProof> {
    const batch = opts.batch ?? 500
    const digest = opts.digest ?? defaultDigest()
    for (let start = 0; start <= c.maxnumber; start += batch) {
        const end = Math.min(start + batch - 1, c.maxnumber)
        const numbers = Array.from({ length: end - start + 1 }, (_, i) => start + i)
        const hashes = await Promise.all(numbers.map(n => digest(`${c.salt}${n}`)))
        const hit = hashes.indexOf(c.challenge)
        if (hit !== -1) return { number: numbers[hit], token: c.token }
        await nextTick()
    }
    throw new Error('Proof of work: no solution in range')
}
