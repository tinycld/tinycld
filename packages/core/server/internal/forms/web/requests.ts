// What the public routes of web forms do with a request and an answer.
import { kv, type RouteContext } from 'ferrobase:server'
import { BUSY_RETRY_SECONDS } from '@tinycld/core/server/internal/forms/web/limits'
import { livePublication } from '@tinycld/core/server/internal/forms/web/publications'
import { allowRequest, type RateRule } from '@tinycld/core/server/rate-limit'

/** The form of the link of a public route, or null. */
export function linkedForm(ctx: RouteContext<true>) {
    // A visitor has no session, so no rule can give them the form. The token of the link is the access: it names one
    // publication, and each route answers only with what a visitor of that form may see
    return livePublication(ctx.admin.db, ctx.params.token)
}

// The same for each cause, so that a visitor cannot tell a form that is off from a link that never was
export const unavailable = () => refusal(404, 'form_unavailable', 'This form is not available')

export const foreignOrigin = () =>
    refusal(403, 'forbidden_origin', 'Send this form from its own page')

export const tooFast = () => refusal(400, 'too_fast', 'Please wait and try again')
export const invalidStamp = () =>
    refusal(400, 'invalid_stamp', 'Please reload the form and try again')
export const invalidProof = () => refusal(400, 'invalid_proof', 'Please wait and try again')

/** The visitor sends something for a field that the form lost. The page reads the form again. */
export const formChanged = () =>
    refusal(
        409,
        'form_changed',
        'This form changed while you filled it in. Check your answers and send it again.'
    )

/** No place for the upload now. */
export function busy() {
    const response = refusal(503, 'busy', 'The server is busy. Try again in a moment.')
    response.headers.set('Retry-After', String(BUSY_RETRY_SECONDS))
    return response
}

/**
 * True when the request fits in the limit of its network on the form, and then it counts. With no known network there is
 * no such limit: all visitors would share one. The network is only in the key, in no row and no log.
 */
export async function allowNetwork(ctx: RouteContext<true>, rule: RateRule, publication: string) {
    if (ctx.client === null) return true
    const key = `${publication} ${ctx.client.network}`
    // Full authority: the counts of a limit are of no user, and a visitor has no session
    return allowRequest({ db: ctx.admin.db, kv }, rule, key)
}

/** The refusal of a limit. The text says when the visitor can try again: at the latest after the whole window. */
export function tooMany(windowMs: number, message: string) {
    const response = refusal(429, 'too_many_requests', message)
    response.headers.set('Retry-After', String(windowMs / 1000))
    return response
}

/**
 * True when a page of this server sent the request: its `Origin` is that of the public URL (`request.url` starts with
 * it), or names the host and port of the `Host` header, for a server that a visitor reaches through a second address.
 * A page of another site cannot set `Host` in a browser, so this protects the visitor. A program that is no browser can
 * send any header, and the other checks of a submit are for it. A request with no `Origin` is refused.
 */
export function isSameOrigin(request: Request): boolean {
    const origin = parsedUrl(request.headers.get('origin'))
    if (origin === null || !['http:', 'https:'].includes(origin.protocol)) return false
    if (origin.origin === new URL(request.url).origin) return true
    // `URL` gives the host in lower case
    return origin.host === request.headers.get('host')?.toLowerCase()
}

/** A visitor sends the text, so it can be anything. */
function parsedUrl(text: string | null): URL | null {
    if (text === null) return null
    try {
        return new URL(text)
    } catch {
        return null
    }
}

/** The body of each refusal of a public route. `errors` has a text for each field that is wrong. */
export function refusal(
    status: number,
    code: string,
    message: string,
    errors?: Record<string, string>
): Response {
    return Response.json({ error: { code, message, errors } }, { status })
}
