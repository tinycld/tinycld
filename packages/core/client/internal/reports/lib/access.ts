// Who may do what with a saved report. The rules of the collections decide; this only
// chooses which actions to offer, so an action never appears that is refused.

export const SHARE_ROLES = [
    { value: 'viewer', label: 'Viewer' },
    { value: 'editor', label: 'Editor' },
] as const
export type ShareRole = (typeof SHARE_ROLES)[number]['value']

export interface ReportAccess {
    isOwner: boolean
    /** The owner, an editor (direct or through a group), or an admin on a published report. */
    canEdit: boolean
    /** The owner or an editor. An admin with no share does not manage the shares. */
    canShare: boolean
    /** An admin who may also edit (Ruling P4). After an unpublish, an admin with no share does not see the report. */
    canPublish: boolean
    /** An admin who has the report only because it is published: with no share, and not its owner. */
    losesOnUnpublish: boolean
    /** The owner, or an admin on a published report; a shipped report only when it is broken. */
    canDelete: boolean
    /** A copy is a new saved report. A guest runs a shipped report, and saves none of it. */
    canCopy: boolean
    isShipped: boolean
}

export const NO_ACCESS: ReportAccess = {
    isOwner: false,
    canEdit: false,
    canShare: false,
    canPublish: false,
    losesOnUnpublish: false,
    canDelete: false,
    canCopy: false,
    isShipped: false,
}

export function reportAccess(input: {
    owner: string
    published: boolean
    /** Null for a report of a user. */
    shippedKey: string | null
    isBroken: boolean
    userId: string
    roles: readonly ShareRole[]
    isAdmin: boolean
    isGuest: boolean
}): ReportAccess {
    const isOwner = input.owner === input.userId
    const canShare = isOwner || input.roles.includes('editor')
    const isManaged = input.isAdmin && input.published
    const canEdit = canShare || isManaged
    const isShipped = Boolean(input.shippedKey)
    return {
        isOwner,
        canEdit,
        canShare,
        canPublish: input.isAdmin && canEdit,
        losesOnUnpublish: isManaged && !isOwner && input.roles.length === 0,
        canDelete: (!isShipped || input.isBroken) && (isOwner || isManaged),
        canCopy: !(input.isGuest && isShipped),
        isShipped,
    }
}

/**
 * Whether a share that the reader can read counts for them. A reader reads their own shares, those of their groups, and
 * each share of a report that they manage. A manager is the owner or an editor, so a group share of another group gives
 * no right that they do not have.
 */
export function isMyShare(share: { user: string | null; group_id: string | null }, userId: string) {
    return share.user === userId || share.group_id !== null
}

type Share = { id: string; user: string | null; group_id: string | null; role: ShareRole | null }

/**
 * Whether a person who may share the report may change the role of this share. The owner may. For an editor, the server
 * asks for an editor share besides the changed one, so the one share that makes them an editor stays as it is. They can
 * delete it.
 */
export function canChangeShare(
    shareId: string,
    input: {
        isOwner: boolean
        userId: string
        /** Each share of the report that the reader can read. */
        shares: readonly Share[]
        /** The groups of the reader. A guest has none. Null until they are loaded. */
        groupIds: ReadonlySet<string> | null
    }
): boolean {
    const { isOwner, userId, shares, groupIds } = input
    if (isOwner) return true
    const editors = shares.filter(share => share.role === 'editor')
    const isSurelyMine = ({ user, group_id }: Share) =>
        user === userId || (group_id !== null && groupIds?.has(group_id) === true)
    const mayBeMine = (share: Share) =>
        isSurelyMine(share) || (share.group_id !== null && groupIds === null)
    const changed = editors.find(share => share.id === shareId)
    if (changed === undefined || !mayBeMine(changed)) return true
    return editors.some(share => share.id !== shareId && isSurelyMine(share))
}

export type RemoveLoss = 'deletes-report' | 'loses-access'

/**
 * What the removal of one share takes, so the dialog asks first. A draft whose owner is removed goes with its last share.
 * A reader who is not its owner loses a draft with their last share of it. A published report stays for both.
 */
export function removeLoss(
    shareId: string,
    input: {
        isOwner: boolean
        userId: string
        published: boolean
        ownerRemoved: boolean
        /** Each share of the report that the reader can read: a reader who may remove one reads them all. */
        shares: readonly Share[]
        /** The groups of the reader. Null until they are loaded. */
        groupIds: ReadonlySet<string> | null
    }
): RemoveLoss | null {
    const { isOwner, userId, published, ownerRemoved, shares, groupIds } = input
    if (published) return null
    const target = shares.find(share => share.id === shareId)
    if (target === undefined) return null
    if (ownerRemoved && shares.length === 1) return 'deletes-report'
    const isMine = ({ user, group_id }: Share) =>
        user === userId || (group_id !== null && (groupIds?.has(group_id) ?? true))
    if (isOwner || !isMine(target)) return null
    return shares.some(share => share.id !== shareId && isMine(share)) ? null : 'loses-access'
}

/** A reader's share roles per report: one report may hold a direct and a group share. */
export function rolesByReport(
    shares: readonly { report: string; role: ShareRole }[]
): Map<string, ShareRole[]> {
    const out = new Map<string, ShareRole[]>()
    for (const share of shares)
        out.set(share.report, [...(out.get(share.report) ?? []), share.role])
    return out
}
