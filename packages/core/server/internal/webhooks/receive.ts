// One delivery of an outside server. The order of the checks is a contract: a sender with no correct signature learns
// only whether the source exists, and it changes nothing but the mark of a line in the log, one time in an hour.

import { type Db, jobs, kv, log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { DELIVERY_JOB, type DeliveryPayload } from '@tinycld/core/server/internal/webhooks/deliver'
import { findSource, type WebhookSource } from '@tinycld/core/server/internal/webhooks/entries'
import {
    isSigned,
    OWN_HEADERS,
    type Stamp,
    signedBytes,
} from '@tinycld/core/server/internal/webhooks/signature'
import { allowRequest, tooManyRequests } from '@tinycld/core/server/rate-limit'

/** For each source. All deliveries with a correct signature count, also the repeated ones. */
export const DELIVERY_LIMIT = { name: 'webhook', limit: 300, windowMs: 60_000 }

const MAX_BODY_BYTES = 1024 * 1024
const MAX_TIME_DIFFERENCE_MS = 5 * 60_000

const refuse = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
const notSigned = () => refuse(403, 'invalid_signature', 'The signature is not correct.')

const LOG_PERIOD_MS = 60 * 60_000
const REFUSALS = {
    'no-secret': 'a delivery was refused: its source has no secret',
    signature: 'a delivery was refused: its signature is not correct',
    // Only for the operator, who can correct a clock. The sender gets the answer for a bad signature
    time: 'a delivery was refused: its time is not within 5 minutes of the clock of this server',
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

const ownStamp = (headers: Headers): Stamp => ({
    id: headers.get(OWN_HEADERS.id) ?? '',
    time: headers.get(OWN_HEADERS.time) ?? '',
    event: headers.get(OWN_HEADERS.event) ?? '',
})

// The prune deletes the row of an id after 7 days, and then the same signed request would be new again
const isOfNow = (time: string) =>
    /^\d+$/.test(time) && Math.abs(Date.now() - Number(time) * 1000) <= MAX_TIME_DIFFERENCE_MS

/** Why the delivery has no correct signature, or null when it has one. */
async function problemOf(
    { external }: WebhookSource,
    headers: Headers,
    body: Uint8Array<ArrayBuffer>,
    secret: string
): Promise<'signature' | 'time' | null> {
    if (external) {
        const signature = headers.get(external.signatureHeader)
        return (await isSigned(body, secret, signature)) ? null : 'signature'
    }
    const stamp = ownStamp(headers)
    const signature = headers.get(OWN_HEADERS.signature)
    if (!(await isSigned(signedBytes(stamp, body), secret, signature))) return 'signature'
    return isOfNow(stamp.time) ? null : 'time'
}

/** Call it only for a delivery with a correct signature: `deliveryId` is code of the package. */
function idAndEvent({ external }: WebhookSource, headers: Headers) {
    if (!external) return ownStamp(headers)
    const { eventHeader } = external
    const event = (eventHeader && headers.get(eventHeader)) || ''
    return { id: external.deliveryId(headers), event }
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
            fields: ['id'],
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
    if (secret === null) return notSigned()
    const problem = await problemOf(source, request.headers, new Uint8Array(body), secret)
    if (problem !== null) {
        await logRefusal(name, problem)
        return notSigned()
    }

    if (!(await allowRequest({ db, kv }, DELIVERY_LIMIT, name))) {
        await logRefusal(name, 'limit')
        return tooManyRequests(DELIVERY_LIMIT.windowMs)
    }

    const { id, event } = idAndEvent(source, request.headers)
    // Without an id, a repeat and a second delivery with the same body look the same
    if (!id) return refuse(400, 'no_delivery_id', 'The delivery has no id.')
    const text = textOf(body)
    if (text === null) return refuse(400, 'not_text', 'The body is not UTF-8 text.')

    const isNew = await store(db, { source: name, delivery_id: id, event, body: text })
    return Response.json(isNew ? { ok: true } : { ok: true, duplicate: true })
}
