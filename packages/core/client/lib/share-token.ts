// The token of the open share SESSION, for a request to a route of a package that no hook makes. `useShareSession` sets
// it. It is never the token of the link, and never the ticket of a file. It is in no store and in no storage: a session
// is a secret for 12 hours, and the page of the share gets a new one at each start.
//
// It belongs to the mounted page, also when a user is signed in: the page of a share uses only the access of its link.

/** The token of each mounted part that asks for a session, in the order in which they began. Null until a part has one. */
const tokens = new Map<symbol, string | null>()

/**
 * `useShareSession` calls it from the time when it asks for a session, with a symbol of its own. A holder keeps its place, also with null, so a
 * page that gets its session late does not win over one that opened after it.
 */
export function setShareToken(holder: symbol, token: string | null): void {
    tokens.set(holder, token)
}

/** For the unmount, and for a part that asks no longer. */
export function removeShareToken(holder: symbol): void {
    tokens.delete(holder)
}

/**
 * The token at this moment, of the last page that opened. Null while that page has none: the token of a page below it opens
 * another link. Read it for each request, and do not keep it: a session gets a new token.
 */
export const getShareToken = (): string | null => [...tokens.values()].at(-1) ?? null

/** The header for the public routes of the package that has the share. Send it to no other address. */
export function shareTokenHeaders(): { 'X-Share-Token': string } | undefined {
    const token = getShareToken()
    return token === null ? undefined : { 'X-Share-Token': token }
}
