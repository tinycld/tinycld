// The link of a share. Each package has its own collection of links and maps its row to `ShareLink`.

import { openLink } from '@tinycld/core/server/internal/sharing/open-link'
import { randomText } from '@tinycld/core/server/internal/sharing/random-text'
import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import type { EditorRole } from '@tinycld/core/shared/lib/editor/editor-mount-types'

export type ShareRole = EditorRole

/** What core needs from the row of a link. */
export interface ShareLink {
    /** The id of the row. It opens nothing. */
    id: string
    /** The secret of the link. Give it to no answer, no log and no signed text: who has it has the link. */
    token: string
    role: ShareRole
    isActive: boolean
    /** Null for a link with no end. */
    expiresAt: number | null
    /** The id of the shared record. */
    target: string
    /**
     * Whether the owner of the link can hold it now: `() => shareOwnerCanHold(…)` of `sharing/owner`. It is a function,
     * so that a link that is closed already costs no read, and each row of a link must name its owner.
     */
    ownerCanHold: () => Promise<boolean>
}

declare const checked: unique symbol

/**
 * A link that core found open: from `resolveShareLink` or `checkShareSession`. A plain row does not have this type, so a route cannot take one by mistake.
 * Do not copy it with other values: `{ ...link, target: 'other' }` keeps the type, and nobody checked that link. The mark
 * is only in the type: the value has no such field.
 */
export type CheckedShareLink = ShareLink & { readonly [checked]: true }

/** The token that a visitor sent, or the id of the row, which a session has. */
export type ShareLinkKey = { token: string } | { id: string }

/**
 * Finds one link. It also gives null when the shared record is gone. It is one function for both keys, so that no rule of
 * the package can be absent for one of them.
 */
export type FindShareLink = (key: ShareLinkKey) => Promise<ShareLink | null>

const RANKS: Record<ShareRole, number> = { viewer: 1, commentor: 2, editor: 3 }

// Not `in`, which also finds `constructor`
const isShareRole = (role: string): role is ShareRole => Object.hasOwn(RANKS, role)

/** An unknown role is never at most, and an unknown limit permits nothing. */
export const shareRoleAtMost = (role: string, limit: string): boolean =>
    isShareRole(role) && isShareRole(limit) && RANKS[role] <= RANKS[limit]

/** All roles can: each person with a link can comment. The role comes from a row, so at run time it can be any text. */
export const canComment = (role: ShareRole): boolean => isShareRole(role)

export const canEdit = (role: ShareRole): boolean => role === 'editor'

const TOKEN_LENGTH = 64
const TOKEN = /^[A-Za-z0-9]{64}$/

/**
 * The secret of a new link. Use it in a function or a route, and not in a seed: there the random values are the same at
 * each run, so the token is known.
 */
export const newShareToken = (): string => randomText(TOKEN_LENGTH)

/** The link of a token that a visitor sent. It throws an error for `shareRefusal` when the link cannot be used. */
export async function resolveShareLink(
    token: string,
    find: FindShareLink,
    now = Date.now()
): Promise<CheckedShareLink> {
    const link = TOKEN.test(token) ? await find({ token }) : null
    // A lookup that ignores the case, or that has a defect, must not open another link
    if (link?.token !== token) throw new ShareLinkError('link_not_found')
    return openLink(link, now)
}
