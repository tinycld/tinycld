import type { BaseCommentRow, Thread } from '@tinycld/core/shared/lib/comments'

/** The threads of one place in a document: a cell, a paragraph. */
export interface CommentDrawerGroup<R extends BaseCommentRow = BaseCommentRow> {
    key: string
    label: string
    /** From `buildThreads`. */
    threads: readonly Thread<R>[]
    /** The place is not in the document any more. */
    isOrphaned?: boolean
    /** The text of the document that the comments are about. */
    quotedText?: string
}

export type CommentFilter = 'open' | 'resolved' | 'orphaned'

export type DrawerRow =
    | { kind: 'group'; key: string; group: CommentDrawerGroup }
    | {
          kind: 'comment'
          key: string
          comment: BaseCommentRow
          isRoot: boolean
          replyCount: number
          threadId: string
      }
    | { kind: 'footer'; key: string; group: CommentDrawerGroup; thread: Thread }

const filterOf = (group: CommentDrawerGroup, { resolvedAt }: Thread): CommentFilter => {
    if (resolvedAt !== null) return 'resolved'
    return group.isOrphaned ? 'orphaned' : 'open'
}

/**
 * The chip that a thread stays in while the user writes in it, whatever its state is now. Undefined for a thread that is
 * in the chip of its state.
 */
export type KeptIn = (thread: Thread) => CommentFilter | undefined

const notKept: KeptIn = () => undefined

/** The one chip that shows and counts the thread. */
const chipOf = (group: CommentDrawerGroup, thread: Thread, keptIn: KeptIn) =>
    keptIn(thread) ?? filterOf(group, thread)

/** How many threads each chip has. */
export function countThreads(
    groups: readonly CommentDrawerGroup[],
    keptIn: KeptIn = notKept
): Record<CommentFilter, number> {
    const counts = { open: 0, resolved: 0, orphaned: 0 }
    for (const group of groups)
        for (const thread of group.threads) counts[chipOf(group, thread, keptIn)] += 1
    return counts
}

/** The chip that has the thread, or null while the thread is not there. */
export function filterOfThread(
    groups: readonly CommentDrawerGroup[],
    threadId: string | null,
    keptIn: KeptIn = notKept
): CommentFilter | null {
    for (const group of groups) {
        const thread = group.threads.find(({ root }) => root.id === threadId)
        if (thread) return chipOf(group, thread, keptIn)
    }
    return null
}

/** One row for each comment, so that a long thread is also a list of which only a part is on the screen. */
export function drawerRows(
    groups: readonly CommentDrawerGroup[],
    filter: CommentFilter,
    keptIn: KeptIn = notKept
): DrawerRow[] {
    const rows: DrawerRow[] = []
    for (const group of groups) {
        const threads = group.threads.filter(thread => chipOf(group, thread, keptIn) === filter)
        if (threads.length === 0) continue
        rows.push({ kind: 'group', key: `group:${group.key}`, group })
        for (const thread of threads) {
            const { root, replies } = thread
            const ofThread = { kind: 'comment', threadId: root.id } as const
            rows.push({
                ...ofThread,
                key: root.id,
                comment: root,
                isRoot: true,
                replyCount: replies.length,
            })
            for (const reply of replies)
                rows.push({
                    ...ofThread,
                    key: reply.id,
                    comment: reply,
                    isRoot: false,
                    replyCount: 0,
                })
            rows.push({ kind: 'footer', key: `footer:${root.id}`, group, thread })
        }
    }
    return rows
}
