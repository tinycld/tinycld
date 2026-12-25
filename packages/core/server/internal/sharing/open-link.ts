// The one place that says if a link is open. A session and a ticket name a link by its row and by a digest of its token.

import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import type { CheckedShareLink, FindShareLink, ShareLink } from '@tinycld/core/server/sharing/link'
import { z } from 'zod'

/** `link` when it is open now. */
export async function openLink(link: ShareLink, now: number): Promise<CheckedShareLink> {
    // The owner last, so that a link that is closed already costs no read
    if (!isUsable(link, now) || (await link.ownerCanHold()) !== true) {
        throw new ShareLinkError('link_gone')
    }
    return link
}

function isUsable(link: ShareLink, now: number): link is CheckedShareLink {
    // `now < expiresAt`, and not its opposite: an end that is no number then closes the link
    const isOpen = link.expiresAt === null || now < link.expiresAt
    return link.isActive === true && isOpen
}

/** A link in a signed text. Its holder can read the text, so it has no token. */
export interface NamedLink {
    id: string
    digest: string
}

export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/)

/**
 * SHA-256 of the token of a link. It says that the row still has the same token, and nobody finds the token from it: the
 * token is 64 random letters and digits.
 */
export async function digestOf(token: string): Promise<string> {
    // The engine of the server has no `TextEncoder`
    const bytes = await new Blob([token]).arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

/** The link of a signed text, with one read of its row. A link that got a new token is another link. */
export async function resolveNamedLink(
    { id, digest }: NamedLink,
    find: FindShareLink,
    now = Date.now()
): Promise<CheckedShareLink> {
    const link = await find({ id })
    if (link?.id !== id || (await digestOf(link.token)) !== digest) {
        throw new ShareLinkError('link_not_found')
    }
    return openLink(link, now)
}
