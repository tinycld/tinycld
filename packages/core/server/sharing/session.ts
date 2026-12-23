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
    link: ShareLink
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

// `tokens` signs for the server and not for one package, so the purpose has the package
const purposeOf = (scope: string) => `share-session:${scope}`

/**
 * Starts a session on a link that `resolveShareLink` gave. `scope` is the name of the package: its sessions are not valid
 * in another one. `visitorId` is the id that the app kept from the last visit.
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
 * The session token of a request, from the header `X-Share-Token`. Null when the request has none: `checkShareSession`
 * refuses the empty text as it refuses each other wrong one.
 */
export const shareTokenOf = (request: Request): string | null =>
    request.headers.get('X-Share-Token') || null
