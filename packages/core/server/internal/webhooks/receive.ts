// One delivery of an outside server. The order of the checks is a contract: a sender with no correct signature learns
// only whether the source exists, and it changes nothing but the mark of a line in the log, one time in an hour.

import { type Db, jobs, kv, log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { DELIVERY_JOB, type DeliveryPayload } from '@tinycld/core/server/internal/webhooks/deliver'
import { findSource, type WebhookSource } from '@tinycld/core/server/internal/webhooks/entries'
import { allowRequest, tooManyRequests } from '@tinycld/core/server/rate-limit'

/** For each source. All deliveries with a correct signature count, also the repeated ones. */
export const DELIVERY_LIMIT = { name: 'webhook', limit: 300, windowMs: 60_000 }

const MAX_BODY_BYTES = 1024 * 1024
const DEFAULT_SIGNATURE_HEADER = 'X-TinyCld-Signature-256'
const SIGNATURE = /^sha256=([0-9a-f]{64})$/i

const refuse = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })

const LOG_PERIOD_MS = 60 * 60_000
const REFUSALS = {
    'no-secret': 'a delivery was refused: its source has no secret',
    signature: 'a delivery was refused: its signature is not correct',
    limit: 'a delivery was refused: its source sent too many in a minute',
}

/**
 * Tells the operator why deliveries do not arrive, one time in an hour for each source and cause. Anyone can cause a
 * refusal, so a line for each would let a sender with no signature fill the log.
 */
async function logRefusal(source: string, cause: keyof typeof REFUSALS, details: object = {}) {
    const key = `webhook-refused:${source}:${cause}`
    // The read comes first, so that a flood writes nothing
    if ((await kv.get(key)) !== null) return
    if (!(await kv.set(key, true, { ifAbsent: true, ttl: LOG_PERIOD_MS }))) return
    log.warn('webhooks.receive', REFUSALS[cause], { source, ...details })
}

/** The answer is the same as for a bad signature, so only the log tells the operator that the secret is missing. */
async function secretOf(name: string, source: WebhookSource): Promise<string | null> {
    let problem = {}
    try {
        const secret = await source.secret()
        if (secret) return secret
    } catch (error) {
        problem = kindOfError(error)
    }
    await logRefusal(name, 'no-secret', problem)
    return null
}

async function isSigned(body: ArrayBuffer, secret: string, signature: string | null) {
    const hex = signature?.match(SIGNATURE)?.[1]
    if (hex === undefined) return false
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], byte => Number.parseInt(byte, 16))
    const algorithm = { name: 'HMAC', hash: 'SHA-256' }
    const raw = new TextEncoder().encode(secret)
    const key = await crypto.subtle.importKey('raw', raw, algorithm, false, ['verify'])
    // In constant time
    return crypto.subtle.verify(algorithm, key, bytes, body)
}

/** The text of the bytes, or null when the database cannot keep it as it is. */
function textOf(body: ArrayBuffer): string | null {
    try {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body)
        return text.includes('\0') ? null : text
    } catch {
        return null
    }
}

interface Delivery {
    source: string
    delivery_id: string
    event: string
    body: string
}

/** Stores the delivery with its job, both or none. False for one that is there already. */
function store(db: Db, delivery: Delivery): Promise<boolean> {
    return db.transaction(async tx => {
        const { source, delivery_id } = delivery
        // A transaction holds the only writer, so no other request can add the row after this
        const [known] = await tx.find('core/webhook_deliveries', {
            where: { source: { _eq: source }, delivery_id: { _eq: delivery_id } },
            limit: 1,
        })
        if (known !== undefined) return false
        const { id } = await tx.create('core/webhook_deliveries', {
            ...delivery,
            received_at: Date.now(),
        })
        // Only the id: a payload has at most 256 KiB
        await jobs.enqueue(DELIVERY_JOB, { delivery: id } satisfies DeliveryPayload)
        return true
    })
}

/** `db` has full authority: the sender has no user, and the signature protects the rows. */
export async function receive(request: Request, name: string, db: Db): Promise<Response> {
    const source = findSource(name)
    if (source === undefined) return refuse(404, 'not_found', 'There is no such source.')

    // The server stops the read at its own limit, 1 MiB by default. An operator can make that limit larger
    const body = await request.arrayBuffer()
    if (body.byteLength > MAX_BODY_BYTES) {
        return refuse(413, 'too_large', 'The body has more than 1 MiB.')
    }

    const secret = await secretOf(name, source)
    const signature = request.headers.get(source.signatureHeader ?? DEFAULT_SIGNATURE_HEADER)
    const isCorrect = secret !== null && (await isSigned(body, secret, signature))
    if (!isCorrect) {
        if (secret !== null) await logRefusal(name, 'signature')
        return refuse(403, 'invalid_signature', 'The signature is not correct.')
    }

    if (!(await allowRequest({ db, kv }, DELIVERY_LIMIT, name))) {
        await logRefusal(name, 'limit')
        return tooManyRequests(DELIVERY_LIMIT.windowMs)
    }

    const id = source.deliveryId(request.headers)
    // Without an id, a repeat and a second delivery with the same body look the same
    if (!id) return refuse(400, 'no_delivery_id', 'The delivery has no id.')
    const text = textOf(body)
    if (text === null) return refuse(400, 'not_text', 'The body is not UTF-8 text.')

    const event = (source.eventHeader && request.headers.get(source.eventHeader)) || ''
    const isNew = await store(db, { source: name, delivery_id: id, event, body: text })
    return Response.json(isNew ? { ok: true } : { ok: true, duplicate: true })
}
