import type { Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { fitText, type TextLimits } from '@tinycld/core/server/internal/notify/fit-text'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { MENTIONS, mentionedOf } from '@tinycld/core/server/internal/notify/mention-rows'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import type { NotificationRequest } from '@tinycld/core/server/internal/notify/request'
import {
    type CommentPart,
    type Mention,
    mentionText,
    partsOf,
    unknownPersonText,
} from '@tinycld/core/shared/internal/lib/comment-parts'
import { cleanName } from '@tinycld/core/shared/internal/lib/person-name'
import {
    MAX_MENTIONS,
    MOST_READ,
    mentionsIn,
    parseMentions,
    tooManyMentions,
} from '@tinycld/core/shared/lib/comments'

export interface MentionInput {
    /** The kind of the package, with the access `record`. Most packages take `comment_mention`. */
    type: string
    comment: RecordRef & {
        /** Only its first 100,000 characters are read for mentions. */
        body: string
        /** The parts of `body`, from `readComment`, so that nobody parses it again. Without them, core parses the body. */
        parts?: readonly CommentPart[]
        /** Null for a visitor with no account, who can mention nobody. */
        author: string | null
        /** For an author whose account has no name. */
        authorName: string | null
    }
    /** The record that has the comment. The kind says who can read it. */
    target: RecordRef
    /** The page that shows the comment. The package writes it, with its own parameters. */
    path: string
    /**
     * For a text that the server writes from the work of several persons, such as a description that they edit together.
     * It has no author, and the title has no name. Never set it for the write of a user: a guest could then mention people.
     * With more than 40 people, only the first 40 of the text are mentioned: the save must not fail, because nobody is
     * there who can correct the text.
     */
    isOfServer?: boolean
    /**
     * Only with `isOfServer`: the text before this save. The log then has a warning only for a save that adds a person after
     * the first 40, or that makes the text too long, and not for each later save of the same text.
     */
    oldBody?: string | null
}

type Log = Pick<NotifyServer['log'], 'warn'>
type BodyMention = ReturnType<typeof parseMentions>[number]

export type SendMention = (
    userIds: readonly string[],
    request: NotificationRequest,
    comment: RecordRef
) => Promise<void>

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

/** `names` has each user of the tokens. The same rule as `MentionName` of the client. */
const shownMention = ({ userId, name }: Mention, names: Map<string, string>) =>
    names.has(userId) ? mentionText(names.get(userId) || name) : unknownPersonText(name)

/** The most of one plain part that the preview reads. Characters that nobody sees can be a long text. */
const MOST_OF_PART = 1000

/** The start of the comment, with names. A cut in a name takes the whole name away: a part of it can be another person. */
function previewOf(parts: readonly CommentPart[], names: Map<string, string>): string {
    let text = ''
    for (const { mention, text: plain } of parts) {
        const start = text.length
        const shown = mention ? shownMention(mention, names) : plain.slice(0, MOST_OF_PART)
        // Clean, so that the cut below is at the same place in `text`
        text += fitText(shown, NO_LIMIT)
        const fitted = fitText(text, BODY)
        if (fitted !== text) {
            const isCutInName = mention !== null && start > 0
            return isCutInName ? `${text.slice(0, start).trimEnd()}…` : fitted
        }
        if (mention === null && plain.length > MOST_OF_PART) return `${text.trimEnd()}…`
    }
    return text
}

/** A person after the first ones has no stored mention, so only the old text says who is new. */
function warnOfLostPeople({ comment, oldBody }: MentionInput, mentions: BodyMention[], log: Log) {
    if (mentions.length <= MAX_MENTIONS) return
    const before = new Set(parseMentions(oldBody ?? '').map(({ userId }) => userId))
    if (mentions.slice(MAX_MENTIONS).every(({ userId }) => before.has(userId))) return
    const { collection, id } = comment
    const text = 'the text mentions too many people, and only the first ones are notified'
    log.warn('notify.mentions', text, { collection, id, count: mentions.length })
}

/** One time, when the text becomes that long, and not at each later save. */
function warnOfLongText({ comment, oldBody }: MentionInput, log: Log) {
    const { collection, id, body } = comment
    if (body.length <= MOST_READ || (oldBody?.length ?? 0) > MOST_READ) return
    const text = 'the text is very long, and only its start is read for mentions'
    log.warn('notify.mentions', text, { collection, id, length: body.length })
}

/** The people of the body who have no mention from an earlier save of the comment. */
async function newlyMentioned(
    db: Tx,
    input: MentionInput,
    mentions: BodyMention[],
    log: Log
): Promise<string[]> {
    const { comment, isOfServer } = input
    // A package that asks `commentProblem` first tells the user. This file cannot: only a package has `reject`
    if (mentions.length > MAX_MENTIONS && !isOfServer) throw new Error(tooManyMentions)
    warnOfLostPeople(input, mentions, log)
    const ids = mentions
        .slice(0, MAX_MENTIONS)
        .map(({ userId }) => userId)
        .filter(id => id !== comment.author && id.length <= MAX_ID)
    if (ids.length === 0) return []
    const known = await mentionedOf(db, comment, ids)
    return ids.filter(id => !known.has(id))
}

/** The roles that see the people of the organization. A guest does not, and an empty role gives no access. */
const MAY_MENTION: ReadonlySet<string> = new Set(['owner', 'admin', 'member'])

async function canMention(db: Tx, { comment, isOfServer }: MentionInput): Promise<boolean> {
    const { author } = comment
    if (author === null) return isOfServer === true
    const [person] = await activeUsers(db, { ids: [author] })
    return person !== undefined && MAY_MENTION.has(person.role)
}

/**
 * Stores who is mentioned, and notifies each person one time for a comment. A person who cannot read the target gets
 * nothing and is not stored, so a later save can still tell them.
 */
export async function sendMentions(
    db: Tx,
    pkg: string,
    input: MentionInput,
    send: SendMention,
    log: Log
): Promise<void> {
    const { type, comment, target, path } = input
    warnOfLongText(input, log)
    const parts = comment.parts ?? partsOf(comment.body.slice(0, MOST_READ))
    const mentions = mentionsIn(parts)
    const people = await newlyMentioned(db, input, mentions, log)
    if (people.length === 0 || !(await canMention(db, input))) return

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
    // The preview is short, so it shows no name after the first ones
    const shown = mentions.slice(0, MAX_MENTIONS).map(({ userId }) => userId)
    const names = await namesOf(db, [...new Set([comment.author ?? '', ...shown])])
    const author =
        cleanName(names.get(comment.author ?? '')) || cleanName(comment.authorName) || 'Someone'
    const request: NotificationRequest = {
        type,
        title: comment.author === null ? 'You were mentioned' : `${author} mentioned you`,
        body: previewOf(parts, names),
        path,
        record: target,
        details: { commentCollection: comment.collection, commentId: comment.id },
    }
    await send(receivers, request, { collection: comment.collection, id: comment.id })
}
