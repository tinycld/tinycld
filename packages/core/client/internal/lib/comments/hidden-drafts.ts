import {
    idOfKey,
    isReplyKey,
    type OpenDraft,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import type { CommentDrawerGroup } from '@tinycld/core/client/internal/lib/comments/drawer-rows'

/** Why the field of a draft cannot show. */
export type HiddenReason = 'deleted' | 'readOnly'

export interface HiddenDraft {
    draftKey: string
    reason: HiddenReason
}

interface Args {
    drafts: readonly OpenDraft[]
    groups: readonly CommentDrawerGroup[]
    /** False while the comments load and after a failure: then no comment is there, and none is deleted. */
    isReady: boolean
    isReadOnly: boolean
}

/** The typed texts of this document that no field shows: the drawer shows each one with its reason. */
export function hiddenDrafts({ drafts, groups, isReady, isReadOnly }: Args): HiddenDraft[] {
    if (!isReady) return []
    const threads = groups.flatMap(group => group.threads)
    const roots = new Set(threads.map(({ root }) => root.id))
    const comments = new Set(
        threads.flatMap(({ root, replies }) => [root, ...replies].map(({ id }) => id))
    )
    return drafts.flatMap(({ key, isTyped }): HiddenDraft[] => {
        if (!isTyped) return []
        const there = isReplyKey(key) ? roots : comments
        if (!there.has(idOfKey(key))) return [{ draftKey: key, reason: 'deleted' }]
        return isReadOnly ? [{ draftKey: key, reason: 'readOnly' }] : []
    })
}
