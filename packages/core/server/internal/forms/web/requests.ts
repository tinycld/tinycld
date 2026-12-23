// What the public routes of web forms do with a request and an answer.

/**
 * True when a page of this server sent the request. `request.url` starts with the public URL of the server, and no
 * header of the client changes it. A request with no `Origin` is refused.
 */
export const isSameOrigin = (request: Request) =>
    request.headers.get('origin') === new URL(request.url).origin

/** The body of each refusal of a public route. `errors` has a text for each field that is wrong. */
export function refusal(
    status: number,
    code: string,
    message: string,
    errors?: Record<string, string>
): Response {
    return Response.json({ error: { code, message, errors } }, { status })
}
