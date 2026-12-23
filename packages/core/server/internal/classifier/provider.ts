// One request to the provider.

import { log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { HttpAnswer } from '@tinycld/core/server/internal/classifier/answer'
import type { Connection } from '@tinycld/core/server/internal/classifier/connection'

// A job has 10 s, and it must still write the cost
const LIMIT_MS = 8_000
const MAX_ANSWER_BYTES = 1024 * 1024

/** The text of the answer, or null when it is too large. */
async function textOf({ body }: Response): Promise<string | null> {
    if (body === null) return ''
    const reader = body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) return new Blob(chunks).text()
        size += value.byteLength
        if (size > MAX_ANSWER_BYTES) {
            await reader.cancel()
            return null
        }
        chunks.push(value)
    }
}

/** The server sent nothing: the package of the job, or the server, may not reach the host. */
const REFUSED_CODES: ReadonlySet<string | undefined> = new Set([
    'capability_missing',
    'egress_refused',
])

/** `lost` is no answer, or only a part of it: the request can have a cost then too. `refused` was never sent. */
export async function ask(
    { endpoint, key }: Connection,
    payload: string
): Promise<HttpAnswer | 'lost' | 'refused'> {
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
            body: payload,
            // Another address must not get the key or the evidence
            redirect: 'manual',
            signal: AbortSignal.timeout(LIMIT_MS),
        })
        const { status, ok, headers } = response
        const body = await textOf(response).catch(error => {
            // The status of a refusal says enough
            if (ok) throw error
            return null
        })
        return { status, retryAfter: headers.get('Retry-After'), body }
    } catch (error) {
        // Not the text of the error, which can have the address or the header
        const kind = kindOfError(error instanceof Error ? (error.cause ?? error) : error)
        if (!REFUSED_CODES.has(kind.code)) {
            log.warn('classifier.request', 'the provider gave no answer', kind)
            return 'lost'
        }
        // An operator or a developer must correct this
        log.error('classifier.request', 'this server may not reach the provider', kind)
        return 'refused'
    }
}
