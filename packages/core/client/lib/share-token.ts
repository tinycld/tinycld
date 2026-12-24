import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'

// The token of the open share SESSION, for a request to a route of a package that no hook makes. `useShareSession` sets
// it. It is never the token of the link, and never the ticket of a file. It is in no store and in no storage: a session
// is a secret for 12 hours, and the page of the share gets a new one at each start.

let sessionToken: string | null = null

/** `useShareSession` calls it. Null takes the token away. */
export function setShareToken(token: string | null): void {
    sessionToken = token || null
}

/** The token at this moment. Read it for each request, and do not keep it: a session gets a new token. */
export const getShareToken = (): string | null => sessionToken

/** The header for the public routes of the package that has the share. Send it to no other address. */
export const shareTokenHeaders = (): { 'X-Share-Token': string } | undefined =>
    sessionToken === null ? undefined : { 'X-Share-Token': sessionToken }

// A user who signs in has the access of the own account. The session would give the one of the link as well
subscribeDb(() => {
    if (currentDb() !== null) setShareToken(null)
})
