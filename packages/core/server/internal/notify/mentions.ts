import type { Tx } from 'ferrobase:server'
import type { NotifyOptions } from '@tinycld/core/server/internal/notify/bind'
import { fitText, type TextLimits } from '@tinycld/core/server/internal/notify/fit-text'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import type { NotificationRequest } from '@tinycld/core/server/internal/notify/request'
import { mentionText, partsOf } from '@tinycld/core/shared/internal/lib/comment-parts'
import { MAX_MENTIONS, parseMentions, tooManyMentions } from '@tinycld/core/shared/lib/comments'

export interface MentionInput {
    /** The kind of the package, with the access `record`. Most packages take `comment_mention`. */
    type: string
    comment: RecordRef & {
        body: string
        /** Null for a visitor with no account, who can mention nobody. */
        author: string | null
        /** For an author whose account has no name. */
        authorName: string | null
    }
    /** The record that has the comment. The kind says who can read it. */
    target: RecordRef
    /** The page that shows the comment. The package writes it, with its own parameters. */
    path: string
}

type Send = (
    userIds: readonly string[],
    request: NotificationRequest,
    options: NotifyOptions
) => Promise<void>

const MENTIONS = 'core/comment_mentions'
const BODY: TextLimits = { characters: 200, bytes: 800 }
const NO_LIMIT: TextLimits = { characters: Infinity, bytes: Infinity }
/** A longer id is of no user, and it could make a write too large. */
const MAX_ID = 32

/** The names of now. An aggregate reads only the name: a row of `users` can have large texts. */
async function namesOf(db: Tx, ids: string[]): Promise<Map<string, string>> {
    const groups = await db.aggregate('users', {
        where: { id: { _in: ids } },
        groupBy: ['id', 'name'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    return new Map(groups.map(({ group: [id, name] }) => [String(id), String(name ?? '')]))
}

/** The start of the comment, with names. A cut in a name takes the whole name away: a part of it can be another person. */
function previewOf(body: string, names: Map<string, string>): string {
    let text = ''
    for (const { mention, text: plain } of partsOf(body)) {
        const start = text.length
        // Clean, so that the cut below is at the same place in `text`
        text += fitText(
            mention ? mentionText(names.get(mention.userId) || mention.name) : plain,
            NO_LIMIT
        )
        const fitted = fitText(text, BODY)
        if (fitted === text) continue
        const isCutInName = mention !== null && start > 0
        return isCutInName ? `${text.slice(0, start).trimEnd()}…` : fitted
    }
    return text
}

/** The people of the body who have no mention from an earlier save of the comment. */
async function newlyMentioned(db: Tx, { comment }: MentionInput): Promise<string[]> {
    const mentions = parseMentions(comment.body)
    // A package that asks `commentProblem` first tells the user. This file cannot: only a package has `reject`
    if (mentions.length > MAX_MENTIONS) throw new Error(tooManyMentions)
    const ids = mentions
        .map(({ userId }) => userId)
        .filter(id => id !== comment.author && id.length <= MAX_ID)
    if (ids.length === 0) return []
    const stored = await db.find(MENTIONS, {
        where: {
            comment_collection: { _eq: comment.collection },
            comment_id: { _eq: comment.id },
            mentioned_user: { _in: ids },
        },
    })
    const known = new Set(stored.map(({ mentioned_user }) => mentioned_user))
    return ids.filter(id => !known.has(id))
}

/** A guest cannot see the people of the organization, so a guest mentions nobody. */
async function canMention(db: Tx, author: string | null): Promise<boolean> {
    if (author === null) return false
    const [person] = await activeUsers(db, { ids: [author] })
    return person !== undefined && person.role !== 'guest'
}

/**
 * Stores who is mentioned, and notifies each person one time for a comment. A person who cannot read the target gets
 * nothing and is not stored, so a later save can still tell them.
 */
export async function sendMentions(
    db: Tx,
    pkg: string,
    input: MentionInput,
    send: Send
): Promise<void> {
    const { type, comment, target, path } = input
    const people = await newlyMentioned(db, input)
    if (people.length === 0 || !(await canMention(db, comment.author))) return

    const decisions = await decideFor(db, pkg, { type, userIds: people, record: target })
    const withDecision = (...wanted: string[]) =>
        people.filter(id => wanted.includes(decisions.get(id) ?? ''))
    // A person with the switch off is stored too: to switch it on must not bring old mentions at the next edit
    const mentioned = withDecision('deliver', 'muted')
    if (mentioned.length === 0) return
    const created_at = Date.now()
    for (const mentioned_user of mentioned) {
        await db.create(MENTIONS, {
            comment_collection: comment.collection,
            comment_id: comment.id,
            target_collection: target.collection,
            target_id: target.id,
            mentioned_user,
            created_at,
        })
    }

    const receivers = withDecision('deliver')
    if (receivers.length === 0) return
    const shown = parseMentions(comment.body).map(({ userId }) => userId)
    const names = await namesOf(db, [...new Set([comment.author ?? '', ...shown])])
    const author =
        names.get(comment.author ?? '')?.trim() || comment.authorName?.trim() || 'Someone'
    const request: NotificationRequest = {
        type,
        title: `${author} mentioned you`,
        body: previewOf(comment.body, names),
        path,
        record: target,
        details: { commentCollection: comment.collection, commentId: comment.id },
    }
    // The key names the comment and not the edit, so a job that runs again sends nothing twice
    await send(receivers, request, { key: `mention:${comment.collection}:${comment.id}` })
}
