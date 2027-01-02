import { createHash, webcrypto } from 'node:crypto'
import { browserCanSolvePow } from '@tinycld/core/client/internal/lib/web-forms/pow-capability'
import { jsDigest, solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import type { PowChallenge } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

// Vitest resolves lib0's sha256 with the node condition (node:crypto), but
// Metro resolves the pure-JS file. Load that file so the test runs what native runs.
vi.mock('lib0/hash/sha256', async () => {
    const { createRequire } = await import('node:module')
    const { dirname, join } = await import('node:path')
    const { pathToFileURL } = await import('node:url')
    const lib0 = dirname(createRequire(import.meta.url).resolve('lib0/package.json'))
    return import(pathToFileURL(join(lib0, 'hash/sha256.js')).href)
})

// React Native gives crypto.getRandomValues (react-native-get-random-values) but
// no crypto.subtle, and msrcrypto sets a global document.
function stubNativeGlobals() {
    vi.stubGlobal('window', {})
    vi.stubGlobal('document', {})
    vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) })
}

const nodeHex = (s: string) => createHash('sha256').update(s).digest('hex')

// The Web Crypto of Node, which a stub of the global does not change
const webCryptoDigest = async (s: string) =>
    Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString(
        'hex'
    )

// The server's challenge: sha256 hex of salt + decimal number.
function challengeFor(salt: string, n: number): PowChallenge {
    return {
        algorithm: 'SHA-256',
        challenge: nodeHex(`${salt}${n}`),
        maxnumber: 50000,
        salt,
        token: 'signed',
    }
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('proof of work on native', () => {
    it('is available, though window and document exist and crypto.subtle does not', () => {
        stubNativeGlobals()
        expect(browserCanSolvePow()).toBe(true)
    })

    // Both digests of the comparison are of Node: on a phone, `subtleDigest` of the module is `jsDigest`
    it('hashes the same as Web Crypto and the server', async () => {
        const inputs = [
            '',
            'abc',
            'Ab3xYz9Qw1Er5Ty7?pub=p1&expires=1765300000123',
            `${'x'.repeat(100)}é漢`,
        ]
        for (const s of inputs) {
            const js = await jsDigest(s)
            expect(js).toBe(await webCryptoDigest(s))
            expect(js).toBe(nodeHex(s))
        }
    })

    it('solves without crypto.subtle and gives the same solution as Web Crypto', async () => {
        const c = challengeFor('Ab3xYz9Qw1Er5Ty7?pub=p1&expires=1765300000123', 31337)
        const viaSubtle = await solveChallenge(c, { digest: webCryptoDigest })
        stubNativeGlobals()
        const native = await solveChallenge(c)
        expect(native).toEqual(viaSubtle)
        expect(native.number).toBe(31337)
    })

    it('solves the worst case of the default difficulty in a reasonable time', async () => {
        const c = challengeFor('Ab3xYz9Qw1Er5Ty7?pub=p1&expires=1765300000123', 50000)
        stubNativeGlobals()
        const started = performance.now()
        await solveChallenge(c)
        const jsMs = performance.now() - started
        vi.unstubAllGlobals()
        const subtleStarted = performance.now()
        await solveChallenge(c, { digest: webCryptoDigest })
        const subtleMs = performance.now() - subtleStarted
        process.stdout.write(
            `pow timing, maxnumber 50000: js ${Math.round(jsMs)} ms, subtle ${Math.round(subtleMs)} ms\n`
        )
        expect(jsMs).toBeLessThan(10_000)
    })
})
