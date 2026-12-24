// The signature of a webhook, for the side that sends and the side that receives.

/** The headers of our own format. A sender in another language needs the same names: `docs/automation.md`. */
export const OWN_HEADERS = {
    id: 'X-TinyCld-Delivery',
    time: 'X-TinyCld-Timestamp',
    event: 'X-TinyCld-Event',
    signature: 'X-TinyCld-Signature-256',
}

/** What the signature of our own format covers with the body: each value as its header has it, or an empty text. */
export interface Stamp {
    id: string
    /** Seconds since 1970. */
    time: string
    event: string
}

const SIGNATURE = /^sha256=([0-9a-f]{64})$/i
const ALGORITHM = { name: 'HMAC', hash: 'SHA-256' }

/** The bytes that our own format signs. No header has a line end, so two stamps never give the same bytes. */
export function signedBytes(
    { id, time, event }: Stamp,
    body: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> {
    const start = new TextEncoder().encode(`v1\n${id}\n${time}\n${event}\n`)
    const bytes = new Uint8Array(start.length + body.length)
    bytes.set(start)
    bytes.set(body, start.length)
    return bytes
}

const keyOf = (secret: string, usage: 'sign' | 'verify') =>
    crypto.subtle.importKey('raw', new TextEncoder().encode(secret), ALGORITHM, false, [usage])

export async function signatureOf(secret: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const key = await keyOf(secret, 'sign')
    const signature = new Uint8Array(await crypto.subtle.sign(ALGORITHM, key, bytes))
    const hex = Array.from(signature, byte => byte.toString(16).padStart(2, '0'))
    return `sha256=${hex.join('')}`
}

export async function isSigned(
    bytes: Uint8Array<ArrayBuffer>,
    secret: string,
    signature: string | null
): Promise<boolean> {
    const hex = signature?.match(SIGNATURE)?.[1]
    if (hex === undefined) return false
    const given = Uint8Array.from(hex.match(/../g) ?? [], byte => Number.parseInt(byte, 16))
    // In constant time
    return crypto.subtle.verify(ALGORITHM, await keyOf(secret, 'verify'), given, bytes)
}
