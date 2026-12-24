// The session of a visitor with no account, who opened a share link. It is a signed token, and nothing stores it. So each
// request reads the link again: the session ends when the link does.

import type { tokens } from 'ferrobase:server'
import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import {
    isVisitorId,
    newVisitorId,
    visitorName,
} from '@tinycld/core/server/internal/sharing/visitor'
import {
    type CheckedShareLink,
    type FindShareLink,
    resolveShareLink,
    type ShareLink,
    type ShareRole,
    shareRoleAtMost,
} from '@tinycld/core/server/sharing/link'
import { z } from 'zod'

/** The package's own `tokens` of `ferrobase:server`. */
interface TokenServer {
    tokens: typeof tokens
}

export const SHARE_SESSION_MS = 12 * 60 * 60 * 1000

/** What the app needs to open the shared record. The package adds the `name` and the `mimeType` of the record. */
export interface ShareSessionAnswer {
    sessionToken: string
    /** The app sends it at the next visit. Show it to no other visitor: each client can send it as its own. */
    visitorId: string
    displayName: string
    role: ShareRole
    target: string
}

export interface ShareSession {
    /** The link as it is now. */
    link: CheckedShareLink
    visitorId: string
    displayName: string
    /** The role that the session got at its start. The link permits it now too. */
    role: ShareRole
}

const claimsSchema = z.object({
    visitorId: z.string().refine(isVisitorId),
    role: z.custom<ShareRole>(role => typeof role === 'string' && shareRoleAtMost(role, 'editor')),
    target: z.string().min(1),
})

// Ferrobase signs a token for the package that calls, so no other package can verify it. The scope is a second border: in
// one package, a session of one scope is not valid in another scope.
const purposeOf = (scope: string) => `share-session:${scope}`

/**
 * Starts a session on a link that `resolveShareLink` gave. The package that opens a session must also check it: another
 * package cannot, because Ferrobase signs a token for one package. `scope` is the name of the package. `visitorId` is the
 * id that the app kept from the last visit.
 */
export async function openShareSession(
    { tokens }: TokenServer,
    scope: string,
    { token, role, target }: ShareLink,
    visitorId = ''
): Promise<ShareSessionAnswer> {
    const visitor = isVisitorId(visitorId) ? visitorId : newVisitorId()
    const sessionToken = await tokens.sign({
        purpose: purposeOf(scope),
        subject: token,
        data: { visitorId: visitor, role, target },
        ttl: SHARE_SESSION_MS,
    })
    const displayName = await visitorName(visitor)
    return { sessionToken, visitorId: visitor, displayName, role, target }
}

/**
 * The session of a request. Call it for each request, before each read and each write: it reads the link again. It throws
 * an error for `shareRefusal` when the link is gone, has another target, or permits less than the session.
 */
export async function checkShareSession(
    server: TokenServer,
    scope: string,
    sessionToken: string,
    find: FindShareLink,
    now?: number
): Promise<ShareSession> {
    const { token, claims } = await readSession(server, scope, sessionToken)
    const link = await resolveShareLink(token, find, now)
    const { visitorId, role, target } = claims
    if (link.target !== target || !shareRoleAtMost(role, link.role)) {
        throw new ShareLinkError('invalid_token')
    }
    return { link, visitorId, displayName: await visitorName(visitorId), role }
}

async function readSession({ tokens }: TokenServer, scope: string, sessionToken: string) {
    const { subject, data } = await tokens
        .verify(sessionToken, { purpose: purposeOf(scope) })
        .catch((error: unknown) => {
            // A visitor does not learn if the token ended or was never one
            throw isTokenRefusal(error) ? new ShareLinkError('invalid_token') : error
        })
    const claims = claimsSchema.safeParse(data)
    if (!claims.success) throw new ShareLinkError('invalid_token')
    return { token: subject, claims: claims.data }
}

const isTokenRefusal = (error: unknown): boolean =>
    error instanceof Error &&
    'code' in error &&
    (error.code === 'invalid_token' || error.code === 'token_expired')

/**
 * The header `X-Share-Token` of a request. It has the token of the SESSION, the `sessionToken` of `openShareSession`, and
 * not the token of the link, which the old app sent in the same header. Null when the request has none: give
 * `checkShareSession` the empty text, which it refuses as each other wrong one.
 */
export const shareTokenOf = (request: Request): string | null =>
    request.headers.get('X-Share-Token') || null
