// The token of the open share SESSION, for a request to a route of a package that no hook makes. `useShareSession` sets
// it. It is never the token of the link, and never the ticket of a file. It is in no store and in no storage: a session
// is a secret for 12 hours, and the page of the share gets a new one at each start.
//
// It belongs to the mounted page, also when a user is signed in: the page of a share uses only the access of its link.

/** The token of each mounted part that has a session, in the order in which the parts got their first one. */
const tokens = new Map<symbol, string>()

/** `useShareSession` calls it, with a symbol of its own. Null takes away only the token of that holder. */
export function setShareToken(holder: symbol, token: string | null): void {
    // A holder that is there keeps its place, so a new session of an older page does not win
    if (token) tokens.set(holder, token)
    else tokens.delete(holder)
}

/**
 * The token at this moment, of the last page that opened. Read it for each request, and do not keep it: a session gets a
 * new token.
 */
export const getShareToken = (): string | null => [...tokens.values()].at(-1) ?? null

/** The header for the public routes of the package that has the share. Send it to no other address. */
export function shareTokenHeaders(): { 'X-Share-Token': string } | undefined {
    const token = getShareToken()
    return token === null ? undefined : { 'X-Share-Token': token }
}
