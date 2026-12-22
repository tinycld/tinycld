import { createHmac } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32Bytes(secret: string): Buffer {
    const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()]
        .map(letter => BASE32.indexOf(letter).toString(2).padStart(5, '0'))
        .join('')
    return Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => Number.parseInt(byte, 2)))
}

/**
 * The code that an authenticator app shows (RFC 6238: SHA-1, 6 digits, steps of 30 seconds). The server takes a code
 * one time, so a second one in the same step is the code of `stepsAhead` 1.
 */
export function totpCode(secret: string, stepsAhead = 0): string {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + stepsAhead))
    const hash = createHmac('sha1', base32Bytes(secret)).update(counter).digest()
    const value = hash.readUInt32BE(hash[hash.length - 1] & 0x0f) & 0x7fffffff
    return String(value % 1_000_000).padStart(6, '0')
}
