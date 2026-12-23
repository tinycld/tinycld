// The proof of work of a submit: find the number of a challenge. The server stores nothing until a proof comes back,
// because the token of the challenge has what the check needs.
import { tokens } from 'ferrobase:server'
import { readToken } from '@tinycld/core/server/internal/forms/web/token'
import {
    POW_LIFE_MS,
    POW_MAX_NUMBER,
    type PowChallenge,
    type PowProof,
} from '@tinycld/core/shared/internal/lib/web-forms/proof'

const PURPOSE = 'forms.pow'

const NUMBERS = POW_MAX_NUMBER + 1
// The values from here would give the small numbers more often than the others
const VALUE_LIMIT = 2 ** 32 - (2 ** 32 % NUMBERS)

/** Never `Math.random`, whose next values can be computed from the values before. */
function secretNumber() {
    const values = new Uint32Array(1)
    do crypto.getRandomValues(values)
    while (values[0] >= VALUE_LIMIT)
    return values[0] % NUMBERS
}

const toHex = (bytes: Uint8Array) =>
    Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

async function sha256(text: string) {
    // The engine of the server has no `TextEncoder`
    const bytes = await new Blob([text]).arrayBuffer()
    return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
}

/** What the token signs. The number is not in it, because each holder can read it. */
interface Signed {
    salt: string
    challenge: string
}

export async function makeChallenge(publication: string): Promise<PowChallenge> {
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)))
    const challenge = await sha256(`${salt}${secretNumber()}`)
    const data: Signed = { salt, challenge }
    const token = await tokens.sign({
        purpose: PURPOSE,
        subject: publication,
        data,
        ttl: POW_LIFE_MS,
    })
    return { algorithm: 'SHA-256', challenge, salt, maxnumber: POW_MAX_NUMBER, token }
}

/**
 * The key of a correct proof, or null. It does not use the proof up: the submit that takes it keeps the key, so that no
 * other submit can. The key comes from the signed data and not from a text that the visitor sends, so each way to write
 * one proof gives one key.
 */
export async function checkProof(proof: PowProof, publication: string): Promise<string | null> {
    // A visitor sends it, so it can be anything
    const number = proof?.number
    if (!Number.isInteger(number) || number < 0 || number > POW_MAX_NUMBER) return null
    const signed = await readToken<Signed>(proof.token, PURPOSE, publication)
    if (signed === null) return null
    return (await sha256(`${signed.salt}${number}`)) === signed.challenge ? signed.challenge : null
}
