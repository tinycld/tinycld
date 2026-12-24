// The rules of the comment collection of a package: see "Comments" in CONVERSION.md

import type { AggregateGroup, Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import type { Notifications } from '@tinycld/core/server/notify'
import { cleanName, nameOfPerson } from '@tinycld/core/shared/internal/lib/person-name'
import { type BaseCommentRow, commentProblem } from '@tinycld/core/shared/lib/comments'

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
     * collection, so it knows only the id. `bindComments` takes the row type from `pathOf`.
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
    beforeCommit(
        address: string,
        run: (context: {
            readonly changes: readonly { readonly operation: string; readonly id: string }[]
        }) => Promise<void>
    ): void
}

/** The package's own objects. */
export interface CommentServer {
    hooks: CommentHooks
    /** `reject` of `ferrobase:server`. */
    reject: (code: string, message: string, options?: { readonly field?: string }) => Error
    /** The answer of `bindNotifications`. */
    notifications: Pick<Notifications, 'notifyMentions' | 'withdrawMentions'>
}

export interface CommentCollection<R extends BaseCommentRow> {
    /** Such as `widgets/comments`. */
    collection: string
    /** The record that has the comments, and the field of a comment with its id. */
    target: { collection: string; field: keyof R & string }
    /** The kind of the notification of a mention, with the access `record`. Most packages take `comment_mention`. */
    type: string
    /** The page that shows the comment. */
    pathOf: (comment: R) => string
}

/** A client reads all comments of a record, and Ferrobase refuses a read of more than 10,000 rows: then nobody has any. */
const MOST_COMMENTS = 5000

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
 * The rules that the comments of each package have. Call it one time for a comment collection, at the top of the server
 * entry of the package:
 *
 *     bindComments({ hooks, reject, notifications }, {
 *         collection: 'widgets/comments',
 *         target: { collection: 'widgets/orders', field: 'order' },
 *         type: 'comment_mention',
 *         pathOf: ({ id, order, parent_id }: Rec<'widgets/comments'>) =>
 *             `/a/widgets/${order}?thread=${parent_id ?? id}`,
 *     })
 *
 * - A new comment gets its author and the name from the server, and its mentions notify the people.
 * - After that, a user can change only `body`, as the author, and `resolved_at`. Server code with full authority can
 *   change each field.
 * - A record has at most 5,000 comments. Only a test gives another `most`.
 * - The delete of a comment, also with its thread or its record, takes the notifications of its mentions away.
 */
export function bindComments<R extends BaseCommentRow>(
    { hooks, reject, notifications }: CommentServer,
    { collection, target, type, pathOf }: CommentCollection<R>,
    most = MOST_COMMENTS
): void {
    /** Refuses a wrong text, and tells the people whom it mentions. */
    async function takeBody(record: R, db: Tx) {
        const problem = commentProblem(record.body)
        if (problem !== null) throw reject('bad_comment', problem, { field: 'body' })
        await notifications.notifyMentions(db, {
            type,
            comment: {
                collection,
                id: record.id,
                body: record.body,
                author: record.author,
                authorName: record.author_name,
            },
            target: { collection: target.collection, id: String(record[target.field]) },
            path: pathOf(record),
        })
    }

    async function refuseWrongThread(record: R, db: CommentReads) {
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

    async function refuseTooMany(record: R, db: CommentReads) {
        const [all] = await db.aggregate(collection, {
            where: { [target.field]: { _eq: String(record[target.field]) } },
            measures: [{ fn: 'count', as: 'comments' }],
        })
        if (Number(all.values.comments) < most) return
        const message =
            'There is no room for more comments here. Delete a thread that nobody needs.'
        throw reject('too_many_comments', message)
    }

    hooks.before(collection, 'create', async ({ user, authority, db, ...context }) => {
        const record = context.record as R
        await refuseWrongThread(record, db)
        await refuseTooMany(record, db)
        if (authority === 'user' && user !== null) record.author = user.id
        record.author_name = await authorNameOf(record, db)
        await takeBody(record, db)
    })

    hooks.before(collection, 'update', async ({ user, authority, db, ...context }) => {
        const record = context.record as R
        const old = context.old as Readonly<R>
        if (authority === 'user') {
            const field = changedField(record, old)
            if (field !== undefined) {
                const message = 'Only the text of a comment can change, and if it is resolved.'
                throw reject('not_changeable', message, { field })
            }
            if (record.body !== old.body && user?.id !== old.author) {
                const message = 'Only the author can change the text of a comment.'
                throw reject('not_yours', message, { field: 'body' })
            }
        }
        if (record.body !== old.body) await takeBody(record, db)
    })

    // Not in `before`, which does not run for a comment that goes away with its thread or with its record
    hooks.beforeCommit(collection, async ({ changes }) => {
        const ids = changes.filter(({ operation }) => operation === 'delete').map(({ id }) => id)
        if (ids.length > 0) await notifications.withdrawMentions({ collection, type, ids })
    })
}
