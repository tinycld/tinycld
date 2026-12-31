import type { ReadDb } from 'ferrobase:server'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'

export const MENTIONS = 'core/comment_mentions'

/** It names the comment and not the edit, so a person gets one notification for a comment. */
export const mentionKey = ({ collection, id }: RecordRef) => `mention:${collection}:${id}`

const MOST_USERS = 100

/** Those of the users who have a stored mention of the comment. At most 100 users: Ferrobase refuses a longer `_in`. */
export async function mentionedOf(
    db: ReadDb,
    comment: RecordRef,
    userIds: string[]
): Promise<Set<string>> {
    const stored = await db.find(MENTIONS, {
        where: {
            comment_collection: { _eq: comment.collection },
            comment_id: { _eq: comment.id },
            mentioned_user: { _in: userIds },
        },
        fields: ['mentioned_user'],
        // At most one row for each user
        limit: MOST_USERS,
    })
    return new Set(stored.map(({ mentioned_user }) => mentioned_user))
}
