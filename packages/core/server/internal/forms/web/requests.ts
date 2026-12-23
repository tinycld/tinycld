// What the public routes of web forms do with a request and an answer.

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
