import { createHash } from 'node:crypto'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import {
    POW_MAX_NUMBER,
    type PowChallenge,
} from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { describe, expect, it } from 'vitest'

const digest = async (s: string) => createHash('sha256').update(s).digest('hex')

const challengeFor = async (number: number, maxnumber = POW_MAX_NUMBER): Promise<PowChallenge> => ({
    algorithm: 'SHA-256',
    salt: 'salt',
    challenge: await digest(`salt${number}`),
    maxnumber,
    token: 'signed',
})

describe('solveChallenge', () => {
    it.each([0, 1234, POW_MAX_NUMBER])('finds %i and gives it with the token', async number => {
        const proof = await solveChallenge(await challengeFor(number), { digest })
        expect(proof).toEqual({ number, token: 'signed' })
    })

    it('rejects when no number matches', async () => {
        await expect(
            solveChallenge(await challengeFor(11, 10), { batch: 4, digest })
        ).rejects.toThrow(/no solution/)
    })

    it('hashes with Web Crypto by default', async () => {
        const proof = await solveChallenge(await challengeFor(7, 20))
        expect(proof.number).toBe(7)
    })
})
