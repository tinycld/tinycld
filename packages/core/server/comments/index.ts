// The rules of the comment collection of a package: see "Comments" in CONVERSION.md

import type { Address, AggregateGroup, Rec, Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import {
    type WithdrawMentionsPayload,
    withdrawMentionsJob,
} from '@tinycld/core/server/internal/notify/withdraw-mentions'
import type { Notifications } from '@tinycld/core/server/notify'
import { cleanName, nameOfPerson } from '@tinycld/core/shared/internal/lib/person-name'
import {
    type BaseCommentRow,
    MOST_CHARACTERS,
    readComment,
} from '@tinycld/core/shared/lib/comments'

/** The reads of a collection of the package. Core does not know its name. */
interface CommentReads {
    get(collection: string, id: string): Promise<Readonly<Record<string, unknown>> | null>
    aggregate(
        collection: string,
        query: {
            readonly where: Record<string, { readonly _eq: string }>
            readonly measures: readonly { readonly fn: 'count'; readonly as: string }[]
        }
    ): Promise<AggregateGroup[]>
}

interface WriteContext {
    /**
     * A comment. TypeScript compares the `hooks` of the package, which have a type parameter and overloads, with no
     * collection, so it knows only the id.
     */
    readonly record: { id: string }
    readonly user: { readonly id: string } | null
    readonly authority: 'user' | 'full'
    readonly db: Tx & CommentReads
}

/** The part of `hooks` of `ferrobase:server` that the comments use. */
export interface CommentHooks {
    before(
        address: string,
        operation: 'create',
        run: (context: WriteContext) => Promise<void>
    ): void
    before(
        address: string,
        operation: 'update',
        run: (context: WriteContext & { readonly old: { readonly id: string } }) => Promise<void>
    ): void
    before(
        address: string,
        operation: 'delete',
        run: (context: { readonly record: { readonly id: string } }) => Promise<void>
    ): void
}

/** The part of `cron` of `ferrobase:server` that the daily check uses. */
export interface CommentCron {
    schedule(name: string, spec: string, job: string, options: { readonly payload: object }): void
}

/** The package's own objects. */
export interface CommentServer {
    cron: CommentCron
    hooks: CommentHooks
    kv: Pick<typeof import('ferrobase:server').kv, 'limit'>
    /** `reject` of `ferrobase:server`. */
    reject: (code: string, message: string, options?: { readonly field?: string }) => Error
    /** The answer of `bindNotifications`. */
    notifications: Pick<Notifications, 'notifyMentions' | 'withdrawMentions'>
}

/**
 * The collections that have the fields of a comment. TypeScript reads this file with the schemas of the package that
 * calls it, so a wrong collection, field or `pathOf` is an error there. Core itself has no such collection.
 */
type CommentAddress = {
    [A in Address]: Rec<A> extends BaseCommentRow ? A : never
}[Address]

export interface CommentCollection<A extends CommentAddress> {
    /** Such as `widgets/comments`. */
    collection: A
    /** The record that has the comments, and the field of a comment with its id. */
    target: { collection: Address; field: keyof NoInfer<Rec<A>> & string }
    /** The kind of the notification of a mention, with the access `record`. Most packages take `comment_mention`. */
    type: string
    /** The page that shows the comment. */
    pathOf: (comment: NoInfer<Rec<A>>) => string
    /** The longest text. 4,000 with no value, and at most 10,000. */
    maxCharacters?: number
}

/** The same, for a comment of any package. */
interface AnyCollection {
    collection: string
    target: { collection: string; field: string }
    type: string
    pathOf: (comment: never) => string
    maxCharacters?: number
}

type AnyComment = BaseCommentRow & Readonly<Record<string, unknown>>

/** A client reads all comments of a record, and Ferrobase refuses a read of more than 10,000 rows: then nobody has any. */
const MOST_COMMENTS = 5000

/**
 * Nobody writes so fast. All hooks of one request have 5 s together, and so many texts end in that time only when `canRead`
 * of the kind is fast: it runs in the hook, for each mentioned person.
 */
const MOST_TEXTS = 50
const TEXTS_WINDOW_MS = 10_000

const CHANGEABLE = new Set(['body', 'resolved_at'])

/** The first field that a user may not change. The names that Ferrobase adds start with `_`. */
function changedField(record: object, old: object): string | undefined {
    const before = old as Record<string, unknown>
    const [found] = Object.entries(record).find(
        ([name, value]) =>
            !name.startsWith('_') && !CHANGEABLE.has(name) && !isSame(value, before[name])
    ) ?? [undefined]
    return found
}

/** The name of now. A visitor has no account, and the server code that takes the comment gives the name. */
async function authorNameOf({ author, author_name }: BaseCommentRow, db: Tx) {
    if (author === null) return cleanName(author_name) || null
    const person = await db.get('users', author)
    return person === null ? null : nameOfPerson(person) || null
}

/**
 * Once each day, deletes the mentions whose record of `collection` is gone, and their notifications. It is for the deletes
 * that no hook sees: a record that goes with another one. `bindComments` does it for the comments. A package that calls
 * `notifyMentions` for another text, such as a description, calls this one time for the collection of that text, at the
 * top of its server entry, after `bindNotifications`.
 */
export function checkMentionsDaily(
    { cron }: { cron: CommentCron },
    { collection, type }: { collection: string; type: string }
): void {
    const [pkg] = collection.split('/')
    const name = `${collection.replace('/', '.')}.lost-mentions`
    const payload: WithdrawMentionsPayload = { collection, type }
    cron.schedule(name, '7 4 * * *', withdrawMentionsJob(pkg), { payload })
}

/**
 * The rules that the comments of each package have. Call it one time for a comment collection, at the top of the server
 * entry of the package:
 *
 *     bindComments({ cron, hooks, kv, reject, notifications }, {
 *         collection: 'widgets/comments',
 *         target: { collection: 'widgets/orders', field: 'order' },
 *         type: 'comment_mention',
 *         pathOf: ({ id, order, parent_id }) => `/a/widgets/${order}?thread=${parent_id ?? id}`,
 *     })
 *
 * - A new comment gets its author, the name and the time from the server, and its mentions notify the people.
 * - After that, a user can change only `body`, as the author, and `resolved_at`. Server code with full authority can
 *   change each field.
 * - A record has at most 5,000 comments. Only a test gives another `most`.
 * - A user can save at most 50 texts in 10 s, new comments and edits together, in all comment collections of the package.
 * - The delete of a comment, also with its thread, and the delete of the record take the notifications of the mentions
 *   away. A daily check does it for a record that goes with another one, and for a comment that server code moved.
 */
export function bindComments<A extends CommentAddress>(
    server: CommentServer,
    comments: CommentCollection<A>,
    most?: number
): void
export function bindComments(
    { cron, hooks, kv, reject, notifications }: CommentServer,
    { collection, target, type, maxCharacters, ...comments }: AnyCollection,
    most = MOST_COMMENTS
): void {
    if (maxCharacters !== undefined && maxCharacters > MOST_CHARACTERS) {
        throw new Error(`${collection}: maxCharacters is at most ${MOST_CHARACTERS}`)
    }
    const pathOf = comments.pathOf as (comment: AnyComment) => string

    /** Refuses a wrong text, and tells the people whom it mentions. */
    async function takeBody(record: AnyComment, db: Tx) {
        const { parts, problem } = readComment(record.body, maxCharacters)
        if (problem !== null) throw reject('bad_comment', problem, { field: 'body' })
        await notifications.notifyMentions(db, {
            type,
            comment: {
                collection,
                id: record.id,
                body: record.body,
                parts,
                author: record.author,
                authorName: record.author_name,
            },
            target: { collection: target.collection, id: String(record[target.field]) },
            path: pathOf(record),
        })
    }

    async function refuseWrongThread(record: AnyComment, db: CommentReads) {
        if (record.parent_id === null) return
        const root = await db.get(collection, record.parent_id)
        if (root === null) {
            const message = 'This thread was deleted, so nobody can reply to it.'
            throw reject('thread_gone', message, { field: 'parent_id' })
        }
        // A reply to a reply shows nowhere, and one to another record goes away with that record
        if (root.parent_id !== null || root[target.field] !== record[target.field]) {
            const message = 'A reply belongs to the first comment of a thread, in the same place.'
            throw reject('bad_thread', message, { field: 'parent_id' })
        }
    }

    async function refuseTooMany(record: AnyComment, db: CommentReads) {
        const [all] = await db.aggregate(collection, {
            where: { [target.field]: { _eq: String(record[target.field]) } },
            measures: [{ fn: 'count', as: 'comments' }],
        })
        if (Number(all.values.comments) < most) return
        const message =
            'There is no room for more comments here. Delete a thread that nobody needs.'
        throw reject('too_many_comments', message)
    }

    /**
     * Each text costs some reads and writes, and one request can have thousands of them. The count is in the transaction, so
     * it sees the texts before it in the same request. A refusal takes the whole request back, and its count too.
     */
    async function refuseTooFast(user: { readonly id: string } | null) {
        const key = `core.comments:${user?.id ?? 'visitors'}`
        const { allowed } = await kv.limit({ key, max: MOST_TEXTS, windowMs: TEXTS_WINDOW_MS })
        if (allowed) return
        const message = 'Too many comments in a short time. Wait some seconds, then try again.'
        throw reject('too_many_at_once', message)
    }

    hooks.before(collection, 'create', async ({ user, authority, db, ...context }) => {
        const record = context.record as AnyComment
        if (authority === 'user') await refuseTooFast(user)
        await refuseWrongThread(record, db)
        await refuseTooMany(record, db)
        if (authority === 'user') {
            record.created_at = Date.now()
            if (user !== null) record.author = user.id
        }
        record.author_name = await authorNameOf(record, db)
        await takeBody(record, db)
    })

    hooks.before(collection, 'update', async ({ user, authority, db, ...context }) => {
        const record = context.record as AnyComment
        const old = context.old as Readonly<AnyComment>
        const hasNewText = record.body !== old.body
        if (authority === 'user') {
            const field = changedField(record, old)
            if (field !== undefined) {
                const message = 'Only the text of a comment can change, and if it is resolved.'
                throw reject('not_changeable', message, { field })
            }
            if (hasNewText && user?.id !== old.author) {
                const message = 'Only the author can change the text of a comment.'
                throw reject('not_yours', message, { field: 'body' })
            }
            if (hasNewText) await refuseTooFast(user)
        }
        if (hasNewText) await takeBody(record, db)
    })

    const withdrawAbout = (id: string) =>
        notifications.withdrawMentions({
            collection,
            type,
            target: { collection: target.collection, id },
        })
    // No `beforeCommit` hook of the comments: Ferrobase gives it the whole row of each comment that goes with the record.
    // With 5,000 long ones, the memory of the hook is not enough, and nobody could delete the record. No `before` hook runs
    // for these comments, so the hook of the record does the work for them.
    hooks.before(collection, 'delete', ({ record }) =>
        withdrawAbout(String((record as AnyComment)[target.field]))
    )
    hooks.before(target.collection, 'delete', ({ record }) => withdrawAbout(record.id))
    checkMentionsDaily({ cron }, { collection, type })
}
